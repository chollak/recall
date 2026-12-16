package jobs

import (
	"context"
	"errors"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

type fakeBot struct {
	fakeSender
	edits []string
}

func (b *fakeBot) Edit(_ context.Context, _, _ int64, text string) error {
	b.edits = append(b.edits, text)
	return nil
}

func (b *fakeBot) Download(context.Context, string) ([]byte, string, error) {
	return []byte("OggS"), "file_1.oga", nil
}

type fakePages struct{ body string }

func (p fakePages) Fetch(context.Context, string) (string, error) {
	if p.body == "" {
		return "", errors.New("http 404")
	}
	return p.body, nil
}

func itemsUser(t *testing.T, db *pgxpool.Pool, telegramID int64) string {
	t.Helper()
	ctx := context.Background()
	var id string
	if err := db.QueryRow(ctx, `insert into users (telegram_id, timezone) values ($1, 'Asia/Tashkent')
		on conflict (telegram_id) do update set timezone = 'Asia/Tashkent' returning id`, telegramID).Scan(&id); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{`delete from items where user_id = $1`, `delete from people where user_id = $1`, `delete from tags where user_id = $1`} {
		if _, err := db.Exec(ctx, q, id); err != nil {
			t.Fatal(err)
		}
	}
	// Other tests' records must not be picked up here.
	if _, err := db.Exec(ctx, `update items set status = 'ready' where status in ('new', 'failed', 'processing')`); err != nil {
		t.Fatal(err)
	}
	return id
}

func newItem(t *testing.T, db *pgxpool.Pool, userID, typ, raw, url string) string {
	t.Helper()
	var id string
	if err := db.QueryRow(context.Background(), `insert into items (user_id, type, raw_text, source_url, telegram_file_id, bot_reply_id)
		values ($1, $2::item_type, nullif($3, ''), nullif($4, ''), 'file-1', 77) returning id`, userID, typ, raw, url).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func analysis(remind any) map[string]any {
	return map[string]any{"title": "Позвонить Азизу", "summary": "Про проект.", "tags": []string{"Работа"},
		"kind": "task", "para": "project", "clean_text": "Позвонить Азизу про проект.", "remind_at": remind,
		"people": []map[string]any{{"name": "Азиз", "context": "коллега", "known": true}}, "relations": []any{}}
}

func TestProcessItems(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	log := logx.New(io.Discard, "error", "t")
	now := time.Now()
	user := itemsUser(t, db, 885001)
	note := newItem(t, db, user, "note", "позвонить азизу завтра", "")
	link := newItem(t, db, user, "link", "глянуть", "https://example.com/a")
	voice := newItem(t, db, user, "voice", "", "")

	f := ai.NewFake().RespondWith("analyze_item", analysis(now.Add(48*time.Hour).In(time.FixedZone("T", 5*3600)).Format("2006-01-02T15:04")))
	f.Transcript = "  голосом  "
	bot := &fakeBot{}
	d := ItemDeps{DB: db, AI: f, Pages: fakePages{}, Bot: bot, Log: log}
	n, err := ProcessItems(ctx, d, now)
	if err != nil || n != 3 {
		t.Fatalf("processed %d, %v", n, err)
	}
	var status, clean string
	_ = db.QueryRow(ctx, `select status::text, clean_text from items where id = $1`, note).Scan(&status, &clean)
	if status != "ready" || clean != "Позвонить Азизу про проект." {
		t.Errorf("note %s %q", status, clean)
	}
	_ = db.QueryRow(ctx, `select clean_text from items where id = $1`, link).Scan(&clean)
	if clean != "глянуть" {
		t.Errorf("a link keeps its own text when the page is unreadable: %q", clean)
	}
	var raw string
	_ = db.QueryRow(ctx, `select raw_text from items where id = $1`, voice).Scan(&raw)
	if raw != "голосом" {
		t.Errorf("transcript %q", raw)
	}
	var chunks, tags, people, reminders int
	_ = db.QueryRow(ctx, `select count(*) from chunks where item_id = $1`, note).Scan(&chunks)
	_ = db.QueryRow(ctx, `select count(*) from item_tags it join tags t on t.id = it.tag_id where it.item_id = $1 and t.name = 'работа'`, note).Scan(&tags)
	_ = db.QueryRow(ctx, `select count(*) from people where user_id = $1 and name = 'Азиз'`, user).Scan(&people)
	_ = db.QueryRow(ctx, `select count(*) from reminders where user_id = $1 and status = 'pending'`, user).Scan(&reminders)
	if chunks != 1 || tags != 1 || people != 1 || reminders != 3 {
		t.Errorf("chunks %d tags %d people %d reminders %d", chunks, tags, people, reminders)
	}
	var links int
	_ = db.QueryRow(ctx, `select count(*) from item_links where from_item_id = $1`, note).Scan(&links)
	if links == 0 {
		t.Error("records with the same text must be linked as related")
	}
	if len(bot.edits) != 3 || !strings.HasPrefix(bot.edits[0], "✅ Сохранено: Позвонить Азизу\n#работа\nПапка: Проекты\nЛюди: Азиз") {
		t.Errorf("edits %q", bot.edits)
	}
	if len(bot.texts) != 3 || !strings.HasPrefix(bot.texts[0], "⏰ Напомню ") {
		t.Errorf("confirmations %q", bot.texts)
	}

	// A failing analysis marks the record failed; it is retried only after a while.
	broken := newItem(t, db, user, "note", "x", "")
	if _, err := ProcessItems(ctx, ItemDeps{DB: db, AI: ai.NewFake(), Pages: fakePages{}, Bot: bot, Log: log}, now); err != nil {
		t.Fatal(err)
	}
	var errText *string
	_ = db.QueryRow(ctx, `select status::text, error from items where id = $1`, broken).Scan(&status, &errText)
	if status != "failed" || errText == nil || !strings.Contains(*errText, "no answer") {
		t.Errorf("broken: %s %v", status, errText)
	}
	if n, _ := ProcessItems(ctx, d, now); n != 0 {
		t.Error("a fresh failure must wait before a retry")
	}
	if n, _ := ProcessItems(ctx, d, now.Add(6*time.Minute)); n != 1 {
		t.Error("a failure is retried after five minutes")
	}

	// Voice waits without a bot; a record stuck in processing goes back to the queue.
	quiet := newItem(t, db, user, "voice", "", "")
	_, _ = ProcessItems(ctx, ItemDeps{DB: db, AI: f, Pages: fakePages{}, Log: log}, now)
	_ = db.QueryRow(ctx, `select status::text from items where id = $1`, quiet).Scan(&status)
	if status != "new" {
		t.Errorf("voice without a bot: %s", status)
	}
	_, _ = db.Exec(ctx, `update items set status = 'processing', updated_at = now() - interval '11 minutes' where id = $1`, quiet)
	if n, _ := ProcessItems(ctx, d, now); n != 1 {
		t.Error("a stuck record must be released and processed")
	}
}

func TestSavedNoticeAndFormatWhen(t *testing.T) {
	if got := SavedNotice("T", []string{"машинное обучение"}, "nope", nil); got != "✅ Сохранено: T\n#машинное_обучение" {
		t.Errorf("got %q", got)
	}
	loc, _ := time.LoadLocation("Asia/Tashkent")
	if got := FormatWhen(time.Date(2026, 12, 9, 4, 0, 0, 0, time.UTC), loc); got != "9 дек., 09:00" {
		t.Errorf("got %q", got)
	}
}
