package jobs

import (
	"context"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/chollak/recall/go/internal/telegram"
	"github.com/jackc/pgx/v5/pgxpool"
)

// countingSender gives every message its own id, as Telegram does.
type countingSender struct {
	texts   []string
	buttons int
}

func (c *countingSender) Send(_ context.Context, _ int64, text string, b [][]telegram.Button) (int64, error) {
	c.texts = append(c.texts, text)
	if len(b) > 0 {
		c.buttons++
	}
	return int64(1000 + len(c.texts)), nil
}

func readyItem(t *testing.T, db *pgxpool.Pool, userID, typ, kind, title, summary, text string, created time.Time) string {
	t.Helper()
	var id string
	if err := db.QueryRow(context.Background(), `insert into items (user_id, type, kind, status, title, summary, clean_text, created_at)
		values ($1, $2::item_type, $3::item_kind, 'ready', $4, $5, $6, $7) returning id`,
		userID, typ, kind, title, summary, text, created).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func TestExtractThoughts(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	now := time.Now()
	user := itemsUser(t, db, 885002)
	if _, err := db.Exec(ctx, `update items set thoughts_at = now() where thoughts_at is null`); err != nil {
		t.Fatal(err)
	}
	f := ai.NewFake()
	// An older thought whose vector equals the new record's probe: score 1, shown to the model.
	old := readyItem(t, db, user, "link", "idea", "Старое", "", "старое", now.Add(-48*time.Hour))
	probe, _ := f.Embed(ctx, ai.Call{}, []string{"Онбординг\nПро первую неделю."})
	var oldThought string
	if err := db.QueryRow(ctx, `insert into thoughts (user_id, item_id, title, body, status, embedding)
		values ($1, $2, 'Старая мысль', 'тело', 'kept', $3::vector) returning id`, user, old, store.Vector(probe[0])).Scan(&oldThought); err != nil {
		t.Fatal(err)
	}
	_, _ = db.Exec(ctx, `update items set thoughts_at = now() where id = $1`, old)

	link := readyItem(t, db, user, "link", "idea", "Онбординг", "Про первую неделю.", "длинная статья", now.Add(-time.Minute))
	task := readyItem(t, db, user, "note", "task", "Купить хлеб", "", "купить хлеб", now)
	voice := readyItem(t, db, user, "voice", "note", "", "", "я думаю иначе", now)
	if _, err := db.Exec(ctx, `update thoughts set take_item_id = $2 where id = $1`, oldThought, voice); err != nil {
		t.Fatal(err)
	}
	f.RespondWith("extract_thoughts", map[string]any{"thoughts": []map[string]any{
		{"title": "Онбординг важнее фич", "body": "Первая неделя решает.", "quote": nil,
			"links": []map[string]any{{"ref": 1, "relation": "develops"}}},
		{"title": "Вторая", "body": "Тело.", "quote": "цитата", "links": []any{}},
	}})
	bot := &countingSender{}
	job := &Thoughts{DB: db, AI: f, Bot: bot, Log: logx.New(io.Discard, "error", "t")}
	n, err := job.Run(ctx, now)
	if err != nil || n != 2 {
		t.Fatalf("extracted %d, %v", n, err)
	}
	var pending int
	_ = db.QueryRow(ctx, `select count(*) from items where user_id = $1 and thoughts_at is null`, user).Scan(&pending)
	if pending != 0 {
		t.Errorf("%d records left without thoughts", pending)
	}
	var proposed, withMessage, links, onTask int
	_ = db.QueryRow(ctx, `select count(*), count(telegram_message_id) from thoughts where item_id = $1 and status = 'proposed'`, link).Scan(&proposed, &withMessage)
	_ = db.QueryRow(ctx, `select count(*) from thought_links where from_thought_id = $1 or to_thought_id = $1`, oldThought).Scan(&links)
	_ = db.QueryRow(ctx, `select count(*) from thoughts where item_id = $1`, task).Scan(&onTask)
	if proposed != 2 || withMessage != 2 || links != 2 || onTask != 0 {
		t.Errorf("proposed %d messages %d links %d on task %d", proposed, withMessage, links, onTask)
	}
	var take string
	_ = db.QueryRow(ctx, `select user_take from thoughts where id = $1`, oldThought).Scan(&take)
	if take != "я думаю иначе" {
		t.Errorf("take %q", take)
	}
	all := strings.Join(bot.texts, "|")
	if bot.buttons != 2 || !strings.Contains(all, "↔ развивает вашей мыслью «Старая мысль»") || !strings.Contains(all, "💬 Записал ваше мнение к мысли «Старая мысль».") {
		t.Errorf("messages %q (%d with buttons)", bot.texts, bot.buttons)
	}

	// A failing record waits between attempts and is given up after the last one.
	broken := readyItem(t, db, user, "link", "idea", "X", "Y", "z", now.Add(-48*time.Hour))
	job.AI = ai.NewFake()
	for i, at := range []time.Time{now, now.Add(time.Minute), now.Add(6 * time.Minute), now.Add(12 * time.Minute)} {
		if _, err := job.Run(ctx, at); err != nil {
			t.Fatal(err)
		}
		var done bool
		_ = db.QueryRow(ctx, `select thoughts_at is not null from items where id = $1`, broken).Scan(&done)
		if want := i == 3; done != want {
			t.Fatalf("run %d: done %v, want %v", i, done, want)
		}
	}
}
