package jobs

import (
	"context"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/chollak/recall/go/internal/telegram"
	"github.com/chollak/recall/go/internal/thoughts"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	thoughtsPerRun = 3
	// FreshFor: records saved longer ago get their thoughts quietly (backfill), without Telegram.
	FreshFor = time.Hour
	// neighbourMinScore: below it an older thought is not worth showing to the model.
	neighbourMinScore = 0.35
	// A record whose extraction fails is tried again after thoughtRetryAfter, at most
	// thoughtAttempts times, then marked done without thoughts so it never loops.
	thoughtRetryAfter = 5 * time.Minute
	thoughtAttempts   = 3
)

var skipKinds = map[string]bool{"task": true, "reminder": true, "contact": true}

// Thoughts extracts thoughts from ready records. Mirrors apps/worker/src/extract-thoughts.ts.
type Thoughts struct {
	DB  *pgxpool.Pool
	AI  ai.Provider
	Bot Sender // nil: thoughts wait on the web page
	Log *slog.Logger

	mu       sync.Mutex
	failures map[string]failure
}

type failure struct {
	count int
	at    time.Time
}

// Run handles up to thoughtsPerRun records without thoughts, oldest first.
func (t *Thoughts) Run(ctx context.Context, now time.Time) (int, error) {
	refs, err := store.ListItemsWithoutThoughts(ctx, t.DB, t.waiting(now), thoughtsPerRun)
	if err != nil {
		return 0, err
	}
	done := 0
	for _, ref := range refs {
		ictx := logx.With(ctx, logx.Fields{UserID: ref.UserID, ItemID: ref.ID})
		n, err := t.extract(ictx, ref, now)
		if err != nil {
			if t.fail(ref.ID, now) {
				t.Log.ErrorContext(ictx, "thoughts not extracted; giving up", "err", err)
				if _, err := store.SaveItemThoughts(ictx, t.DB, ref.UserID, ref.ID, nil, nil); err != nil {
					return done, err
				}
			} else {
				t.Log.WarnContext(ictx, "thoughts not extracted; will retry", "err", err)
			}
			continue
		}
		t.forget(ref.ID)
		done += n
	}
	return done, nil
}

// waiting lists records that failed less than thoughtRetryAfter ago.
func (t *Thoughts) waiting(now time.Time) []string {
	t.mu.Lock()
	defer t.mu.Unlock()
	var ids []string
	for id, f := range t.failures {
		if now.Sub(f.at) < thoughtRetryAfter {
			ids = append(ids, id)
		}
	}
	return ids
}

// fail counts a failure and reports whether the record has had its last attempt.
func (t *Thoughts) fail(id string, now time.Time) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.failures == nil {
		t.failures = map[string]failure{}
	}
	f := t.failures[id]
	f.count++
	f.at = now
	if f.count >= thoughtAttempts {
		delete(t.failures, id)
		return true
	}
	t.failures[id] = f
	return false
}

func (t *Thoughts) forget(id string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	delete(t.failures, id)
}

func (t *Thoughts) extract(ctx context.Context, ref store.ItemRef, now time.Time) (int, error) {
	it, ok, err := store.GetThoughtSource(ctx, t.DB, ref.UserID, ref.ID)
	if err != nil || !ok {
		return 0, err
	}
	owner, err := store.GetOwner(ctx, t.DB, it.UserID)
	if err != nil {
		return 0, err
	}
	// A voice record that answers a thought becomes that thought's take.
	answered, answeredTitle, err := store.FindThoughtByTakeItem(ctx, t.DB, it.UserID, it.ID)
	if err != nil {
		return 0, err
	}
	if answered != "" {
		if err := store.SetThoughtTake(ctx, t.DB, it.UserID, answered, it.Text); err != nil {
			return 0, err
		}
		if _, err := store.SaveItemThoughts(ctx, t.DB, it.UserID, it.ID, nil, nil); err != nil {
			return 0, err
		}
		t.send(ctx, it.UserID, owner.TelegramID, "💬 Записал ваше мнение к мысли «"+answeredTitle+"».", nil, "")
		t.Log.InfoContext(ctx, "voice take saved", "thought_id", answered)
		return 0, nil
	}
	if skipKinds[it.Kind] || strings.TrimSpace(it.Text) == "" {
		_, err := store.SaveItemThoughts(ctx, t.DB, it.UserID, it.ID, nil, nil)
		return 0, err
	}

	own := it.Type == "note" || it.Type == "voice"
	probe := joinNonEmpty("\n", it.Title, it.Summary)
	if probe == "" {
		probe = cutRunes(it.Text, 2000)
	}
	call := ai.Call{Purpose: "embed_thought", UserID: it.UserID}
	vecs, err := t.AI.Embed(ctx, call, []string{probe})
	if err != nil {
		return 0, err
	}
	var neighbours []store.SimilarThought
	if len(vecs) == 1 {
		if neighbours, err = store.FindSimilarThoughts(ctx, t.DB, it.UserID, it.ID, vecs[0], 8, neighbourMinScore); err != nil {
			return 0, err
		}
	}
	profile, err := store.GetProfile(ctx, t.DB, it.UserID)
	if err != nil {
		return 0, err
	}
	known := make([]thoughts.Known, len(neighbours))
	score, title := map[string]float64{}, map[string]string{}
	for i, n := range neighbours {
		known[i] = thoughts.Known{ID: n.ID, Title: n.Title, Body: n.Body}
		score[n.ID], title[n.ID] = n.Score, n.Title
	}
	extracted, err := thoughts.Extract(ctx, t.AI, thoughts.Input{
		UserID: it.UserID, Title: it.Title, Text: it.Text, Profile: profile, Own: own, Known: known,
	})
	if err != nil {
		return 0, err
	}
	rows := make([]store.NewThought, len(extracted))
	if len(extracted) > 0 {
		inputs := make([]string, len(extracted))
		for i, x := range extracted {
			inputs[i] = thoughts.EmbeddingInput(x.Title, x.Body)
		}
		if vecs, err = t.AI.Embed(ctx, call, inputs); err != nil {
			return 0, err
		}
		for i, x := range extracted {
			rows[i] = store.NewThought{Title: x.Title, Body: x.Body, Quote: x.Quote, Kept: own}
			if i < len(vecs) {
				rows[i].Embedding = vecs[i]
			}
		}
	}
	ids, err := store.SaveItemThoughts(ctx, t.DB, it.UserID, it.ID, rows, func(ids []string) []store.ThoughtLink {
		var links []store.ThoughtLink
		for i, x := range extracted {
			for _, l := range x.Links {
				s, ok := score[l.ThoughtID]
				if !ok {
					s = 0.5
				}
				links = append(links, store.ThoughtLink{FromID: ids[i], ToID: l.ThoughtID, Relation: l.Relation, Score: s})
			}
		}
		return links
	})
	if err != nil {
		return 0, err
	}

	fresh := now.Sub(it.CreatedAt) < FreshFor
	if fresh {
		for i, x := range extracted {
			var named []thoughts.NamedLink
			for _, l := range x.Links {
				named = append(named, thoughts.NamedLink{Relation: l.Relation, Title: title[l.ThoughtID]})
			}
			text := thoughts.Message(x.Title, x.Body, named)
			switch {
			case !own:
				t.send(ctx, it.UserID, owner.TelegramID, text, thoughts.Buttons(ids[i]), ids[i])
			case len(named) > 0:
				// The person's own note is kept as is; only a link to older thoughts is worth a message.
				t.send(ctx, it.UserID, owner.TelegramID, text, nil, "")
			}
		}
	}
	t.Log.InfoContext(ctx, "thoughts extracted", "thoughts", len(ids), "own", own,
		"neighbours", len(neighbours), "notified", fresh && owner.TelegramID != 0)
	return len(ids), nil
}

// send posts a message; a lost one is not worth a retry: the thought waits on the web page.
// With thoughtID set, the message id is saved so a reply becomes the thought's take.
func (t *Thoughts) send(ctx context.Context, userID string, chatID int64, text string, buttons [][]telegram.Button, thoughtID string) {
	if t.Bot == nil || chatID == 0 {
		return
	}
	id, err := t.Bot.Send(ctx, chatID, text, buttons)
	if err != nil {
		t.Log.WarnContext(ctx, "thought message not sent", "err", err, "thought_id", thoughtID)
		return
	}
	if thoughtID != "" && id != 0 {
		if err := store.SetThoughtMessageID(ctx, t.DB, userID, thoughtID, id); err != nil {
			t.Log.WarnContext(ctx, "thought message id not saved", "err", err, "thought_id", thoughtID)
		}
	}
}

func cutRunes(s string, max int) string {
	if r := []rune(s); len(r) > max {
		return string(r[:max])
	}
	return s
}
