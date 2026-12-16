package jobs

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/analyze"
	"github.com/chollak/recall/go/internal/brief"
	"github.com/chollak/recall/go/internal/extract"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Bot is what the items job needs from Telegram; nil disables voice and chat updates.
type Bot interface {
	Sender
	Edit(ctx context.Context, chatID, messageID int64, text string) error
	Download(ctx context.Context, fileID string) ([]byte, string, error)
}

// PageFetcher downloads a page as text.
type PageFetcher interface {
	Fetch(ctx context.Context, url string) (string, error)
}

// ItemDeps wires the items job.
type ItemDeps struct {
	DB    *pgxpool.Pool
	AI    ai.Provider
	Pages PageFetcher
	Bot   Bot
	Log   *slog.Logger
}

const (
	itemsPerRun = 5
	// A failed item is tried again after retryAfter, while it is younger than retryWindow:
	// about the three retries pg-boss gave it.
	retryAfter  = 5 * time.Minute
	retryWindow = 20 * time.Minute
	// RelatedMinScore: below this cosine similarity two notes are rarely about one thing.
	RelatedMinScore = 0.55
	relatedLimit    = 5
)

// ProcessItems releases items stuck in processing and processes up to itemsPerRun new
// (or recently failed) records: text → analysis → index → ready → people, reminder and
// the bot's "saved" notice. Mirrors processItem in apps/worker.
func ProcessItems(ctx context.Context, d ItemDeps, now time.Time) (int, error) {
	if n, err := store.ReleaseStuckItems(ctx, d.DB, now); err != nil {
		return 0, err
	} else if n > 0 {
		d.Log.WarnContext(ctx, "released items stuck in processing", "count", n)
	}
	ids, err := store.ListItemsToProcess(ctx, d.DB, now, retryAfter, retryWindow, itemsPerRun)
	if err != nil {
		return 0, err
	}
	done := 0
	for _, id := range ids {
		ok, err := processItem(logx.With(ctx, logx.Fields{ItemID: id}), d, id, now)
		if err != nil {
			return done, err
		}
		if ok {
			done++
		}
	}
	return done, nil
}

// processItem returns an error only for database failures that stop the run; a record
// that cannot be processed is marked failed and logged.
func processItem(ctx context.Context, d ItemDeps, id string, now time.Time) (bool, error) {
	it, ok, err := store.ClaimItem(ctx, d.DB, id)
	if err != nil || !ok {
		return false, err
	}
	ctx = logx.With(ctx, logx.Fields{UserID: it.UserID})
	if it.Type == "voice" && d.Bot == nil {
		return false, store.ReleaseItem(ctx, d.DB, it.UserID, it.ID)
	}
	summary, err := analyseItem(ctx, d, it, now)
	if err != nil {
		d.Log.ErrorContext(ctx, "item processing failed", "err", err)
		return false, store.FailItem(ctx, d.DB, it.UserID, it.ID, err.Error())
	}
	d.Log.InfoContext(ctx, "item processed", "type", it.Type, "kind", summary.kind, "tags", summary.tags,
		"related", summary.related, "people", summary.people, "reminder", summary.reminder)
	return true, nil
}

type itemSummary struct {
	kind            string
	tags            []string
	related, people int
	reminder        bool
}

func analyseItem(ctx context.Context, d ItemDeps, it store.Item, now time.Time) (itemSummary, error) {
	text, pageTitle, err := sourceText(ctx, d, it)
	if err != nil {
		return itemSummary{}, err
	}
	if strings.TrimSpace(text) == "" {
		return itemSummary{}, errors.New("item has no text to analyse")
	}
	owner, err := store.GetOwner(ctx, d.DB, it.UserID)
	if err != nil {
		return itemSummary{}, err
	}
	loc, err := time.LoadLocation(owner.Timezone)
	if err != nil {
		loc, _ = time.LoadLocation("Asia/Tashkent")
	}
	tags, err := store.ListUserTagNames(ctx, d.DB, it.UserID, 50)
	if err != nil {
		return itemSummary{}, err
	}
	a, err := analyze.Item(ctx, d.AI, analyze.Input{UserID: it.UserID, Text: text, SourceURL: it.SourceURL,
		PageTitle: pageTitle, ExistingTags: tags, Loc: loc, Now: now})
	if err != nil {
		return itemSummary{}, err
	}
	// The user's own thoughts are kept tidied by AI; articles keep their extracted text.
	clean := text
	if (it.Type == "note" || it.Type == "voice") && a.CleanText != "" {
		clean = a.CleanText
	}
	// Index before marking ready: a failed embedding retries the whole item.
	related, err := indexItem(ctx, d, it, a.Title, a.Summary, clean)
	if err != nil {
		return itemSummary{}, err
	}
	if err := store.CompleteItem(ctx, d.DB, it.UserID, it.ID, store.ItemResult{Title: a.Title, Summary: a.Summary,
		CleanText: clean, Kind: a.Kind, Para: a.Para, Tags: a.Tags}); err != nil {
		return itemSummary{}, err
	}
	mentions := make([]store.Mention, len(a.People))
	names := make([]string, len(a.People))
	for i, p := range a.People {
		mentions[i] = store.Mention{Name: p.Name, Context: p.Context, Known: p.Known}
		names[i] = p.Name
	}
	rels := make([]store.PeopleRelation, len(a.Relations))
	for i, r := range a.Relations {
		rels[i] = store.PeopleRelation{A: r.A, B: r.B, Relation: r.Relation}
	}
	people, err := store.LinkPeopleToItem(ctx, d.DB, it.UserID, it.ID, mentions, rels)
	if err != nil {
		return itemSummary{}, err
	}
	if owner.TelegramID != 0 && d.Bot != nil {
		// Re-read: the bot stores its reply id after saving, possibly after the claim.
		if reply, err := store.BotReplyID(ctx, d.DB, it.UserID, it.ID); err != nil {
			return itemSummary{}, err
		} else if reply != 0 {
			notice := SavedNotice(a.Title, a.Tags, a.Para, names)
			// The record is ready either way; a stale chat message is not worth a retry.
			if err := d.Bot.Edit(ctx, owner.TelegramID, reply, notice); err != nil {
				d.Log.WarnContext(ctx, "saved notice not updated", "err", err)
			}
		}
	}
	if a.RemindAt != nil {
		if err := store.ScheduleReminder(ctx, d.DB, it.UserID, it.ID, *a.RemindAt); err != nil {
			return itemSummary{}, err
		}
		if owner.TelegramID != 0 && d.Bot != nil {
			when := FormatWhen(*a.RemindAt, loc)
			if _, err := d.Bot.Send(ctx, owner.TelegramID, fmt.Sprintf("⏰ Напомню %s: %s", when, a.Title), nil); err != nil {
				d.Log.WarnContext(ctx, "reminder confirmation not sent", "err", err)
			}
		}
	}
	return itemSummary{kind: a.Kind, tags: a.Tags, related: related, people: len(people), reminder: a.RemindAt != nil}, nil
}

func sourceText(ctx context.Context, d ItemDeps, it store.Item) (string, string, error) {
	if it.Type == "voice" {
		t, err := transcribe(ctx, d, it)
		return t, "", err
	}
	if it.Type == "link" && it.SourceURL != "" {
		readable := extract.ReadableURL(it.SourceURL)
		u, perr := url.Parse(readable)
		body, err := d.Pages.Fetch(ctx, readable)
		if err == nil && perr == nil {
			art := extract.ExtractPage(body, u)
			return joinNonEmpty("\n\n", it.RawText, art.Text), art.Title, nil
		}
		// A page we cannot read still has the URL and the user's comment worth tagging.
		d.Log.WarnContext(ctx, "page fetch failed, using message text", "err", err, "url", it.SourceURL)
		if it.RawText != "" {
			return it.RawText, "", nil
		}
		return it.SourceURL, "", nil
	}
	if it.RawText != "" {
		return it.RawText, it.Title, nil
	}
	return it.Title, it.Title, nil
}

func joinNonEmpty(sep string, parts ...string) string {
	var kept []string
	for _, p := range parts {
		if p != "" {
			kept = append(kept, p)
		}
	}
	return strings.Join(kept, sep)
}

func transcribe(ctx context.Context, d ItemDeps, it store.Item) (string, error) {
	if it.RawText != "" {
		return it.RawText, nil // transcribed on an earlier attempt; don't pay twice
	}
	if it.TelegramFileID == "" {
		return "", errors.New("voice item has no telegram file id")
	}
	data, name, err := d.Bot.Download(ctx, it.TelegramFileID)
	if err != nil {
		return "", err
	}
	text, err := d.AI.Transcribe(ctx, ai.Call{Purpose: "transcribe_voice", UserID: it.UserID},
		ai.Audio{Data: data, Filename: name, MimeType: "audio/ogg", DurationSec: it.MediaDurationSec})
	if err != nil {
		return "", err
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return "", errors.New("empty transcript")
	}
	return text, store.SetItemRawText(ctx, d.DB, it.UserID, it.ID, text)
}

func indexItem(ctx context.Context, d ItemDeps, it store.Item, title, summary, text string) (int, error) {
	pieces := extract.Chunk(text, extract.ChunkMaxChars)
	if len(pieces) == 0 {
		pieces = []string{summary}
	}
	inputs := make([]string, len(pieces))
	for i, p := range pieces {
		inputs[i] = extract.EmbeddingInput(p, title, summary)
	}
	vectors, err := d.AI.Embed(ctx, ai.Call{Purpose: "embed_item", UserID: it.UserID}, inputs)
	if err != nil {
		return 0, err
	}
	if len(vectors) != len(pieces) {
		return 0, fmt.Errorf("%w: %d vectors for %d chunks", ai.ErrOutput, len(vectors), len(pieces))
	}
	chunks := make([]store.Chunk, len(pieces))
	for i, p := range pieces {
		chunks[i] = store.Chunk{Text: p, Embedding: vectors[i]}
	}
	if err := store.ReplaceChunks(ctx, d.DB, it.UserID, it.ID, chunks); err != nil {
		return 0, err
	}
	related, err := store.FindSimilarItems(ctx, d.DB, it.UserID, it.ID, MeanUnit(vectors), relatedLimit, RelatedMinScore)
	if err != nil {
		return 0, err
	}
	return len(related), store.SaveItemLinks(ctx, d.DB, it.ID, related)
}

// MeanUnit is the normalised mean of the chunk vectors: the item's own direction.
func MeanUnit(vectors [][]float32) []float32 {
	if len(vectors) == 0 {
		return nil
	}
	sum := make([]float64, len(vectors[0]))
	for _, v := range vectors {
		for i := range sum {
			if i < len(v) {
				sum[i] += float64(v[i])
			}
		}
	}
	var norm float64
	for _, x := range sum {
		norm += x * x
	}
	norm = math.Sqrt(norm)
	if norm == 0 {
		norm = 1
	}
	out := make([]float32, len(sum))
	for i, x := range sum {
		out[i] = float32(x / norm)
	}
	return out
}

var paraLabel = map[string]string{"inbox": "Входящие", "project": "Проекты", "area": "Сферы", "resource": "Ресурсы", "archive": "Архив"}

var spaceRun = regexp.MustCompile(`\s+`)

// SavedNotice replaces the bot's "saved" reply once the record is processed.
func SavedNotice(title string, tags []string, para string, people []string) string {
	lines := []string{"✅ Сохранено: " + title}
	if len(tags) > 0 {
		hashed := make([]string, len(tags))
		for i, t := range tags {
			hashed[i] = "#" + spaceRun.ReplaceAllString(t, "_")
		}
		lines = append(lines, strings.Join(hashed, " "))
	}
	if label := paraLabel[para]; label != "" {
		lines = append(lines, "Папка: "+label)
	}
	if len(people) > 0 {
		lines = append(lines, "Люди: "+strings.Join(people, ", "))
	}
	return strings.Join(lines, "\n")
}

// FormatWhen is "9 дек., 09:00" in loc, like Intl ru-RU with day, short month and time.
func FormatWhen(at time.Time, loc *time.Location) string {
	return brief.ShortDate(at, loc) + ", " + at.In(loc).Format("15:04")
}
