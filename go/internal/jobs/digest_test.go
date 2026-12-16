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

func digestUser(t *testing.T, db *pgxpool.Pool, telegramID int64) string {
	t.Helper()
	ctx := context.Background()
	var id string
	if err := db.QueryRow(ctx, `insert into users (telegram_id, timezone) values ($1, 'Asia/Tashkent')
		on conflict (telegram_id) do update set timezone = 'Asia/Tashkent' returning id`, telegramID).Scan(&id); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{`delete from digests where user_id = $1`, `delete from items where user_id = $1`, `delete from topics where user_id = $1`} {
		if _, err := db.Exec(ctx, q, id); err != nil {
			t.Fatal(err)
		}
	}
	return id
}

func TestSendWeeklyDigests(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	log := logx.New(io.Discard, "error", "t")
	// Sunday 2032-02-15 19:30 in Tashkent; the week starts Monday 2032-02-09.
	now := time.Date(2032, 2, 15, 14, 30, 0, 0, time.UTC)
	busy := digestUser(t, db, 882001)
	quiet := digestUser(t, db, 882002)
	for i, title := range []string{"Первая", "Вторая", "Третья"} {
		if _, err := db.Exec(ctx, `insert into items (user_id, type, status, title, created_at)
			values ($1, 'note', 'ready', $2, $3)`, busy, title, now.Add(-time.Duration(i+1)*24*time.Hour)); err != nil {
			t.Fatal(err)
		}
	}
	// Saved before the week: not in it.
	if _, err := db.Exec(ctx, `insert into items (user_id, type, status, title, created_at)
		values ($1, 'note', 'ready', 'Прошлая неделя', $2)`, quiet, now.Add(-10*24*time.Hour)); err != nil {
		t.Fatal(err)
	}
	// A page untouched for 40 days with one source: only the topic check goes out.
	pages := digestUser(t, db, 882003)
	if _, err := db.Exec(ctx, `insert into topics (user_id, title, body, written_at, created_at)
		values ($1, 'Забытая', 'текст', $2, $2)`, pages, now.Add(-40*24*time.Hour)); err != nil {
		t.Fatal(err)
	}
	f := ai.NewFake().RespondWith("weekly_digest", map[string]any{
		"intro":     "Неделя заметок.",
		"themes":    []map[string]any{{"title": "Заметки", "insight": "Их три", "records": []int{1}}},
		"next_step": nil,
	})

	if _, err := SendWeeklyDigests(ctx, db, f, &fakeSender{fail: true}, log, now); err != nil {
		t.Fatal(err)
	}
	var claims int
	_ = db.QueryRow(ctx, `select count(*) from digests where user_id = $1`, busy).Scan(&claims)
	if claims != 0 {
		t.Fatal("a failed send must release the week")
	}

	ok := &fakeSender{}
	if _, err := SendWeeklyDigests(ctx, db, f, ok, log, now); err != nil {
		t.Fatal(err)
	}
	var mine []string
	lintOnly := 0
	for i, c := range ok.chats {
		switch c {
		case 882001:
			mine = append(mine, ok.texts[i])
		case 882002:
			t.Fatal("a quiet week with no topics must send nothing")
		case 882003:
			if want := "🧹 Проверка тем\n\n💤 Давно не обновлялись: «Забытая» (40 дн.). Ещё актуально?\n🌿 Тонкие темы из одной мысли: «Забытая». Добавить материал или забыть?"; ok.texts[i] != want {
				t.Fatalf("topic check only, got %q", ok.texts[i])
			}
			lintOnly++
		}
	}
	if lintOnly != 1 {
		t.Fatalf("topic check sent %d times", lintOnly)
	}
	if len(mine) != 1 || !strings.Contains(mine[0], "записей: 3") || !strings.Contains(mine[0], "(Третья)") {
		t.Fatalf("got %q", mine)
	}
	var count int
	var start time.Time
	_ = db.QueryRow(ctx, `select item_count, period_start from digests where user_id = $1 and sent_at is not null`, busy).Scan(&count, &start)
	if count != 3 || !start.Equal(time.Date(2032, 2, 8, 19, 0, 0, 0, time.UTC)) {
		t.Fatalf("item_count %d, period_start %v", count, start)
	}

	again := &fakeSender{}
	_, _ = SendWeeklyDigests(ctx, db, f, again, log, now)
	for _, c := range again.chats {
		if c == 882001 {
			t.Fatal("sent twice in one week")
		}
	}
}
