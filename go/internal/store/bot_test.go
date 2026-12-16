package store

import (
	"context"
	"testing"
	"time"
)

func TestBotQueries(t *testing.T) {
	db := TestPool(t)
	ctx := context.Background()
	now := time.Now()
	user, err := UpsertTelegramUser(ctx, db, 886001, "Шукур")
	if err != nil {
		t.Fatal(err)
	}
	if again, _ := UpsertTelegramUser(ctx, db, 886001, "Шукур Б"); again != user {
		t.Fatal("same account, other user")
	}
	if _, err := db.Exec(ctx, `delete from items where user_id = $1`, user); err != nil {
		t.Fatal(err)
	}

	link := NewBotItem{Type: "link", SourceURL: "https://x.dev/a", RawText: "почитать", MessageID: 10}
	it, created, err := SaveBotItem(ctx, db, user, link)
	if err != nil || !created {
		t.Fatalf("save: %v %v", created, err)
	}
	if again, created, err := SaveBotItem(ctx, db, user, link); err != nil || created || again.ID != it.ID {
		t.Fatalf("webhook retry: %+v %v %v", again, created, err)
	}
	if found, ok, _ := FindItemBySourceURL(ctx, db, user, "https://x.dev/a"); !ok || found.ID != it.ID || found.TelegramMessageID != 10 {
		t.Errorf("by url: %+v", found)
	}
	if err := SetBotReplyID(ctx, db, user, it.ID, 11); err != nil {
		t.Fatal(err)
	}
	if found, ok, _ := FindItemByTelegramMessage(ctx, db, user, 11); !ok || found.ID != it.ID {
		t.Error("by bot reply")
	}
	voice, _, err := SaveBotItem(ctx, db, user, NewBotItem{Type: "voice", FileID: "f", Duration: 7})
	if err != nil {
		t.Fatal(err)
	}
	if ok, _ := AmendItem(ctx, db, user, it.ID, "почитать\n\nещё"); !ok {
		t.Error("amend")
	}
	var status, raw string
	_ = db.QueryRow(ctx, `select status::text, raw_text from items where id = $1`, it.ID).Scan(&status, &raw)
	if status != "new" || raw != "почитать\n\nещё" {
		t.Errorf("amended %s %q", status, raw)
	}

	var thought string
	if err := db.QueryRow(ctx, `insert into thoughts (user_id, item_id, title, body, telegram_message_id) values ($1, $2, 'Мысль', 'b', 20) returning id`, user, it.ID).Scan(&thought); err != nil {
		t.Fatal(err)
	}
	if id, title, _ := ThoughtByMessage(ctx, db, user, 20); id != thought || title != "Мысль" {
		t.Error("thought by message")
	}
	if title, _ := DecideThought(ctx, db, user, thought, false); title != "Мысль" {
		t.Error("decide")
	}
	if err := SetThoughtTakeItem(ctx, db, user, thought, voice.ID); err != nil {
		t.Fatal(err)
	}
	_ = db.QueryRow(ctx, `select status::text from thoughts where id = $1`, thought).Scan(&status)
	if status != "kept" {
		t.Errorf("take item keeps the thought: %s", status)
	}
	if title, _ := DecideThought(ctx, db, user, "00000000-0000-0000-0000-000000000000", true); title != "" {
		t.Error("missing thought")
	}

	var rem string
	if err := db.QueryRow(ctx, `insert into reminders (user_id, item_id, remind_at, status) values ($1, $2, $3, 'sent') returning id`, user, it.ID, now).Scan(&rem); err != nil {
		t.Fatal(err)
	}
	if ok, _ := SnoozeReminder(ctx, db, user, rem, now.Add(time.Hour)); !ok {
		t.Error("snooze")
	}
	if ok, _ := CloseReminder(ctx, db, user, rem); !ok {
		t.Error("close")
	}
	if ok, _ := CloseReminder(ctx, db, user, rem); ok {
		t.Error("closed twice")
	}

	if _, err := db.Exec(ctx, `insert into login_requests (code, expires_at) values ('code-ok', $1), ('code-old', $2)
		on conflict (code) do update set status = 'pending', expires_at = excluded.expires_at`, now.Add(time.Minute), now.Add(-time.Minute)); err != nil {
		t.Fatal(err)
	}
	if ok, _ := ConfirmLogin(ctx, db, "code-ok", user, now); !ok {
		t.Error("login")
	}
	if ok, _ := ConfirmLogin(ctx, db, "code-old", user, now); ok {
		t.Error("expired login confirmed")
	}
}
