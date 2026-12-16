package bot

import (
	"context"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

type sent struct {
	chat, replyTo int64
	text          string
}

type fakeAPI struct {
	replies []sent
	edits   []string
	toasts  []string
	next    int64
}

func (f *fakeAPI) Reply(_ context.Context, chat, replyTo int64, text string) (int64, error) {
	f.replies = append(f.replies, sent{chat, replyTo, text})
	f.next++
	return 5000 + f.next, nil
}
func (f *fakeAPI) Edit(_ context.Context, _, _ int64, text string) error {
	f.edits = append(f.edits, text)
	return nil
}
func (f *fakeAPI) AnswerCallback(_ context.Context, _, text string) error {
	f.toasts = append(f.toasts, text)
	return nil
}
func (f *fakeAPI) Typing(context.Context, int64) error { return nil }

func (f *fakeAPI) last() string {
	if len(f.replies) == 0 {
		return ""
	}
	return f.replies[len(f.replies)-1].text
}

const tgID = 887001

func setup(t *testing.T) (*pgxpool.Pool, *Handler, *fakeAPI, string) {
	t.Helper()
	db := store.TestPool(t)
	user, err := store.UpsertTelegramUser(context.Background(), db, tgID, "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(context.Background(), `delete from items where user_id = $1`, user); err != nil {
		t.Fatal(err)
	}
	api := &fakeAPI{}
	h := &Handler{DB: db, API: api, Log: logx.New(io.Discard, "error", "t"), Now: time.Now}
	return db, h, api, user
}

var msgID int64 = 100

func dm(text string, mod ...func(*Message)) Update {
	msgID++
	m := &Message{MessageID: msgID, Chat: Chat{ID: tgID, Type: "private"}, From: &User{ID: tgID, FirstName: "Шукур"}, Text: text}
	for _, f := range mod {
		f(m)
	}
	return Update{UpdateID: msgID, Message: m}
}

func withURL(text, u string) func(*Message) {
	return func(m *Message) {
		m.Entities = append(m.Entities, Entity{Type: "url", Offset: strings.Index(text, u), Length: len(u)})
	}
}

func TestCaptureAndReplies(t *testing.T) {
	db, h, api, user := setup(t)
	ctx := context.Background()

	note := dm("мысль про онбординг")
	h.Handle(ctx, note)
	var status string
	var reply int64
	if err := db.QueryRow(ctx, `select status::text, bot_reply_id from items where user_id = $1 and telegram_message_id = $2`, user, note.Message.MessageID).Scan(&status, &reply); err != nil {
		t.Fatal(err)
	}
	if status != "new" || reply == 0 || api.last() != savedText["note"] {
		t.Errorf("note: %s %d %q", status, reply, api.last())
	}
	h.Handle(ctx, note) // webhook retry
	if api.last() != textDuplicate {
		t.Errorf("retry: %q", api.last())
	}

	// A text reply to the bot's "saved" adds to the record.
	h.Handle(ctx, dm("и ещё деталь", func(m *Message) { m.ReplyTo = &ReplyMessage{MessageID: reply} }))
	var raw string
	_ = db.QueryRow(ctx, `select raw_text from items where bot_reply_id = $1`, reply).Scan(&raw)
	if raw != "мысль про онбординг\n\nи ещё деталь" || !strings.HasPrefix(api.last(), "Дополнил запись") {
		t.Errorf("amend: %q %q", raw, api.last())
	}

	text := "почитать https://x.dev/a"
	h.Handle(ctx, dm(text, withURL(text, "https://x.dev/a")))
	h.Handle(ctx, dm(text, withURL(text, "https://x.dev/a")))
	if api.last() != textDuplicateLink("") {
		t.Errorf("duplicate link: %q", api.last())
	}
	many := "https://x.dev/a https://y.dev/b https://z.dev/c"
	h.Handle(ctx, dm(many, withURL(many, "https://x.dev/a"), withURL(many, "https://y.dev/b"), withURL(many, "https://z.dev/c")))
	if api.last() != textLinks(2, 1) {
		t.Errorf("links: %q", api.last())
	}

	h.Handle(ctx, dm("", func(m *Message) { m.Voice = &Media{FileID: "f1", Duration: 12} }))
	var dur int
	_ = db.QueryRow(ctx, `select media_duration_sec from items where user_id = $1 and telegram_file_id = 'f1'`, user).Scan(&dur)
	if dur != 12 {
		t.Errorf("voice duration %d", dur)
	}
	h.Handle(ctx, dm("", func(m *Message) {}))
	if api.last() != textUnsupported {
		t.Errorf("unsupported: %q", api.last())
	}

	// Edited text replaces the record's text.
	edit := dm("мысль про онбординг, поправил")
	edit.Message.MessageID = note.Message.MessageID
	h.Handle(ctx, Update{UpdateID: 1, EditedMessage: edit.Message})
	_ = db.QueryRow(ctx, `select raw_text from items where telegram_message_id = $1 and user_id = $2`, note.Message.MessageID, user).Scan(&raw)
	if raw != "мысль про онбординг, поправил" || !strings.HasPrefix(api.last(), "Обновил запись") {
		t.Errorf("edit: %q %q", raw, api.last())
	}

	// Groups are ignored.
	n := len(api.replies)
	group := dm("в группе")
	group.Message.Chat.Type = "group"
	h.Handle(ctx, group)
	if len(api.replies) != n {
		t.Error("answered in a group")
	}
}

func TestCommandsAndButtons(t *testing.T) {
	db, h, api, user := setup(t)
	ctx := context.Background()
	now := time.Now()

	h.Handle(ctx, dm("/help"))
	h.Handle(ctx, dm("/ask"))
	h.Handle(ctx, dm("/ask что я знаю?"))
	if api.replies[0].text != textHelp || api.replies[1].text != textAskUsage || api.replies[2].text != textAskUnavailable {
		t.Errorf("commands: %+v", api.replies)
	}
	h.Ask = func(_ context.Context, u, q string) (string, error) { return "ответ на " + q, nil }
	h.Handle(ctx, dm("/ask@recall_bot что я знаю?"))
	if api.last() != "ответ на что я знаю?" {
		t.Errorf("ask: %q", api.last())
	}
	// A question in plain words is answered in reply and not saved; a note is still saved.
	q := dm("Кто знает PHP?")
	h.Handle(ctx, q)
	if r := api.replies[len(api.replies)-1]; r.text != "ответ на Кто знает PHP?" || r.replyTo != q.Message.MessageID {
		t.Errorf("question: %+v", r)
	}
	var saved int
	_ = db.QueryRow(ctx, `select count(*) from items where telegram_message_id = $1`, q.Message.MessageID).Scan(&saved)
	if saved != 0 {
		t.Error("a question must not be saved")
	}
	_, _ = db.Exec(ctx, `insert into login_requests (code, expires_at) values ('bot-login', $1)
		on conflict (code) do update set status = 'pending', expires_at = excluded.expires_at`, now.Add(time.Minute))
	h.Handle(ctx, dm("/start login_bot-login"))
	h.Handle(ctx, dm("/start login_bot-login"))
	if api.replies[len(api.replies)-2].text != textLoginOK || api.last() != textLoginExpired {
		t.Errorf("login: %+v", api.replies[len(api.replies)-2:])
	}

	// Thought buttons and a text take by reply.
	var item, thought, rem string
	_ = db.QueryRow(ctx, `insert into items (user_id, type, raw_text) values ($1, 'note', 'x') returning id`, user).Scan(&item)
	_ = db.QueryRow(ctx, `insert into thoughts (user_id, item_id, title, body, telegram_message_id) values ($1, $2, 'Мысль', 'b', 900) returning id`, user, item).Scan(&thought)
	press := func(data string) {
		h.Handle(ctx, Update{UpdateID: 2, CallbackQuery: &CallbackQuery{ID: "q", From: User{ID: tgID}, Data: data,
			Message: &Message{MessageID: 900, Chat: Chat{ID: tgID, Type: "private"}, Text: "💡 Мысль"}}})
	}
	press("th:skip:" + thought)
	var status string
	_ = db.QueryRow(ctx, `select status::text from thoughts where id = $1`, thought).Scan(&status)
	if status != "dismissed" || api.edits[len(api.edits)-1] != "💡 Мысль\n\n"+textThoughtSkipped {
		t.Errorf("skip: %s %q", status, api.edits)
	}
	press("th:take:" + thought)
	if api.toasts[len(api.toasts)-1] != textThoughtWaitTake {
		t.Errorf("take toast %q", api.toasts)
	}
	h.Handle(ctx, dm("я не согласен", func(m *Message) { m.ReplyTo = &ReplyMessage{MessageID: 900} }))
	var take string
	_ = db.QueryRow(ctx, `select status::text, user_take from thoughts where id = $1`, thought).Scan(&status, &take)
	if status != "kept" || take != "я не согласен" || api.last() != textTakeSaved("Мысль") {
		t.Errorf("take: %s %q %q", status, take, api.last())
	}

	_ = db.QueryRow(ctx, `insert into reminders (user_id, item_id, remind_at, status) values ($1, $2, $3, 'sent') returning id`, user, item, now).Scan(&rem)
	press("rem:hour:" + rem)
	press("rem:done:" + rem)
	press("rem:done:" + rem)
	if got := api.toasts[len(api.toasts)-3:]; got[0] != textReminderHour || got[1] != textReminderDone || got[2] != textReminderGone {
		t.Errorf("reminder toasts %q", got)
	}
}
