package jobs

import (
	"bytes"
	"context"
	"errors"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/chollak/recall/go/internal/telegram"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestParseEnabled(t *testing.T) {
	got, err := ParseEnabled(" reminders , ")
	if err != nil || !got["reminders"] || len(got) != 1 {
		t.Fatalf("got %v %v", got, err)
	}
	if _, err := ParseEnabled("reminder"); err == nil || !strings.Contains(err.Error(), "unknown job reminder") {
		t.Fatalf("typo must fail, got %v", err)
	}
}

func TestRunOnceKeepsGoingAfterAFailure(t *testing.T) {
	var buf bytes.Buffer
	ran := 0
	RunOnce(context.Background(), logx.New(&buf, "info", "t"), []Job{
		{Name: "a", Run: func(context.Context, time.Time) (int, error) { return 0, errors.New("boom") }},
		{Name: "b", Run: func(context.Context, time.Time) (int, error) { ran++; return 2, nil }},
	}, time.Now())
	if ran != 1 || !strings.Contains(buf.String(), "boom") || !strings.Contains(buf.String(), `"count":2`) || !strings.Contains(buf.String(), "request_id") {
		t.Fatalf("ran=%d log=%s", ran, buf.String())
	}
}

func TestReminderText(t *testing.T) {
	title, same, long := "Позвонить", "Позвонить", strings.Repeat("ы", 700)
	if got := ReminderText(&title, &same); got != "⏰ Напоминание: Позвонить" {
		t.Errorf("got %q", got)
	}
	if got := ReminderText(nil, &long); !strings.HasPrefix(got, "⏰ Напоминание: запись\n\n") || len([]rune(got)) != len([]rune("⏰ Напоминание: запись\n\n"))+previewChars {
		t.Errorf("bad long text, %d runes", len([]rune(got)))
	}
}

type fakeSender struct {
	fail  bool
	chats []int64
	texts []string
}

func (f *fakeSender) Send(_ context.Context, chat int64, text string, _ [][]telegram.Button) (int64, error) {
	if f.fail {
		return 0, errors.New("blocked")
	}
	f.chats = append(f.chats, chat)
	f.texts = append(f.texts, text)
	return 1, nil
}

func seedReminder(t *testing.T, db *pgxpool.Pool, telegramID int64, at time.Time) (userID, reminderID string) {
	t.Helper()
	ctx := context.Background()
	err := db.QueryRow(ctx, `insert into users (telegram_id) values ($1)
		on conflict (telegram_id) do update set display_name = null returning id`, telegramID).Scan(&userID)
	if err != nil {
		t.Fatal(err)
	}
	// Leftovers of an earlier run against the same database would be due by now.
	if _, err := db.Exec(ctx, `delete from reminders where user_id = $1`, userID); err != nil {
		t.Fatal(err)
	}
	var itemID string
	if err := db.QueryRow(ctx, `insert into items (user_id, type, status, title, raw_text)
		values ($1, 'note', 'ready', 'Позвонить маме', 'Позвонить маме вечером') returning id`, userID).Scan(&itemID); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(ctx, `insert into reminders (user_id, item_id, remind_at) values ($1, $2, $3) returning id`,
		userID, itemID, at).Scan(&reminderID); err != nil {
		t.Fatal(err)
	}
	return userID, reminderID
}

func status(t *testing.T, db *pgxpool.Pool, id string) string {
	t.Helper()
	var s string
	if err := db.QueryRow(context.Background(), `select status::text from reminders where id = $1`, id).Scan(&s); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestDeliverReminders(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	now := time.Now()
	_, due := seedReminder(t, db, 880001, now.Add(-time.Minute))
	_, later := seedReminder(t, db, 880002, now.Add(time.Hour))
	log := logx.New(io.Discard, "error", "t")

	failing := &fakeSender{fail: true}
	if n, err := DeliverReminders(ctx, db, failing, log, now); err != nil || n != 0 {
		t.Fatalf("n=%d err=%v", n, err)
	}
	if status(t, db, due) != "pending" {
		t.Fatal("a failed send must go back to pending")
	}

	ok := &fakeSender{}
	if _, err := DeliverReminders(ctx, db, ok, log, now); err != nil {
		t.Fatal(err)
	}
	found := false
	for i, c := range ok.chats {
		if c == 880001 && strings.Contains(ok.texts[i], "Позвонить маме") {
			found = true
		}
		if c == 880002 {
			t.Fatal("a future reminder was sent")
		}
	}
	if !found || status(t, db, due) != "sent" || status(t, db, later) != "pending" {
		t.Fatalf("found=%v due=%s later=%s", found, status(t, db, due), status(t, db, later))
	}
	again := &fakeSender{}
	_, _ = DeliverReminders(ctx, db, again, log, now)
	for _, c := range again.chats {
		if c == 880001 {
			t.Fatal("sent twice")
		}
	}
}
