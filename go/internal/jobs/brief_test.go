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
	"github.com/jackc/pgx/v5/pgxpool"
)

// Each run picks its own "now" far from other runs, so leftovers in a shared database
// never make a user due.
func briefUser(t *testing.T, db *pgxpool.Pool, telegramID int64, hour int) string {
	t.Helper()
	ctx := context.Background()
	var id string
	if err := db.QueryRow(ctx, `insert into users (telegram_id, brief_hour, timezone) values ($1, $2, 'Asia/Tashkent')
		on conflict (telegram_id) do update set brief_hour = $2 returning id`, telegramID, hour).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `delete from briefs where user_id = $1`, id); err != nil {
		t.Fatal(err)
	}
	return id
}

func oldThought(t *testing.T, db *pgxpool.Pool, userID, title string) {
	t.Helper()
	ctx := context.Background()
	var itemID string
	if err := db.QueryRow(ctx, `insert into items (user_id, type, status, title) values ($1, 'link', 'ready', 'Статья') returning id`, userID).Scan(&itemID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `insert into thoughts (user_id, item_id, title, body, status, created_at)
		values ($1, $2, $3, 'тело', 'kept', now() - interval '30 days')`, userID, itemID, title); err != nil {
		t.Fatal(err)
	}
}

func TestSendMorningBriefs(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	log := logx.New(io.Discard, "error", "t")
	// 05:30 UTC = 10:30 in Tashkent: due for hour 10, not for hour 3.
	now := time.Date(2031, 3, 4, 5, 30, 0, 0, time.UTC)
	withThought := briefUser(t, db, 881001, 10)
	quiet := briefUser(t, db, 881002, 10)
	merged := briefUser(t, db, 881003, 10)
	_, _ = db.Exec(ctx, `delete from ai_actions where user_id = $1`, merged)
	_, _ = db.Exec(ctx, `insert into ai_actions (user_id, kind, summary, undo) values ($1, 'merge_people', 'Склеил «А» с «А Б»', '{}')`, merged)
	oldThought(t, db, withThought, "Старая мысль "+t.Name())
	_ = quiet
	f := ai.NewFake().RespondWith("brief_question", map[string]string{"question": "Где применить?"})

	failing := &fakeSender{fail: true}
	if _, err := SendMorningBriefs(ctx, db, f, failing, log, now); err != nil {
		t.Fatal(err)
	}
	var claims int
	_ = db.QueryRow(ctx, `select count(*) from briefs where user_id = $1`, withThought).Scan(&claims)
	if claims != 0 {
		t.Fatal("a failed send must release the day")
	}

	ok := &fakeSender{}
	if _, err := SendMorningBriefs(ctx, db, f, ok, log, now); err != nil {
		t.Fatal(err)
	}
	var mine []string
	for i, c := range ok.chats {
		if c == 881001 {
			mine = append(mine, ok.texts[i])
		}
		if c == 881002 {
			t.Fatal("nothing to say must send nothing")
		}
	}
	if len(mine) != 1 || !strings.Contains(mine[0], "Старая мысль") || !strings.Contains(mine[0], "Вопрос дня: Где применить?") {
		t.Fatalf("got %q", mine)
	}
	var report []string
	for i, c := range ok.chats {
		if c == 881003 {
			report = append(report, ok.texts[i])
		}
	}
	var unreported int
	_ = db.QueryRow(ctx, `select count(*) from ai_actions where user_id = $1 and reported_at is null`, merged).Scan(&unreported)
	if len(report) != 1 || report[0] != "🤖 Что я сделал сам:\n1. Склеил «А» с «А Б»" || unreported != 0 {
		t.Fatalf("report %q unreported=%d", report, unreported)
	}
	var shown int
	_ = db.QueryRow(ctx, `select show_count from thoughts where user_id = $1`, withThought).Scan(&shown)
	if shown != 1 {
		t.Fatalf("show_count = %d", shown)
	}

	again := &fakeSender{}
	_, _ = SendMorningBriefs(ctx, db, f, again, log, now)
	for _, c := range again.chats {
		if c == 881001 {
			t.Fatal("sent twice on one day")
		}
	}
}
