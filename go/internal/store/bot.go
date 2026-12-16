package store

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// UpsertTelegramUser finds or creates the user of a Telegram account and refreshes its
// display name; returns the user id.
func UpsertTelegramUser(ctx context.Context, db *pgxpool.Pool, telegramID int64, displayName string) (string, error) {
	var id string
	err := db.QueryRow(ctx, `insert into users (telegram_id, display_name) values ($1, nullif($2, ''))
		on conflict (telegram_id) do update set display_name = excluded.display_name returning id`,
		telegramID, displayName).Scan(&id)
	return id, wrap("upsert telegram user", err)
}

// BotItem is a record as the bot needs it.
type BotItem struct {
	ID, Title, SourceURL, RawText string
	TelegramMessageID             int64 // 0 when the record did not come from a message
}

// NewBotItem is a record the bot saves from a message. MessageID 0: not tied to a message.
type NewBotItem struct {
	Type, SourceURL, RawText, Title, FileID string
	Duration                                int
	MessageID                               int64
}

const botItemCols = `id, coalesce(title, ''), coalesce(source_url, ''), coalesce(raw_text, ''), coalesce(telegram_message_id, 0)`

func scanBotItem(row pgx.Row) (BotItem, bool, error) {
	var it BotItem
	err := row.Scan(&it.ID, &it.Title, &it.SourceURL, &it.RawText, &it.TelegramMessageID)
	if err == pgx.ErrNoRows {
		return BotItem{}, false, nil
	}
	return it, err == nil, err
}

// SaveBotItem stores a record; with a message id a second save of the same message (a
// webhook retry) returns the first record and created = false.
func SaveBotItem(ctx context.Context, db *pgxpool.Pool, userID string, in NewBotItem) (BotItem, bool, error) {
	var msg *int64
	if in.MessageID != 0 {
		msg = &in.MessageID
	}
	var dur *int
	if in.Type == "voice" {
		dur = &in.Duration
	}
	it, ok, err := scanBotItem(db.QueryRow(ctx, `insert into items (user_id, type, source_url, raw_text, title, telegram_file_id, media_duration_sec, telegram_message_id)
		values ($1, $2::item_type, nullif($3, ''), nullif($4, ''), nullif($5, ''), nullif($6, ''), $7, $8)
		on conflict (user_id, telegram_message_id) do nothing returning `+botItemCols,
		userID, in.Type, in.SourceURL, in.RawText, in.Title, in.FileID, dur, msg))
	if err != nil || ok {
		return it, ok, wrap("save bot item", err)
	}
	it, ok, err = scanBotItem(db.QueryRow(ctx, `select `+botItemCols+` from items where user_id = $1 and telegram_message_id = $2`, userID, in.MessageID))
	if err == nil && !ok {
		err = fmt.Errorf("conflict without an existing row")
	}
	return it, false, wrap("save bot item", err)
}

// FindItemBySourceURL is the user's oldest record of a link.
func FindItemBySourceURL(ctx context.Context, db *pgxpool.Pool, userID, url string) (BotItem, bool, error) {
	it, ok, err := scanBotItem(db.QueryRow(ctx, `select `+botItemCols+` from items
		where user_id = $1 and source_url = $2 order by created_at limit 1`, userID, url))
	return it, ok, wrap("find item by source url", err)
}

// FindItemByTelegramMessage is the record saved from a message or answered by the bot's reply.
func FindItemByTelegramMessage(ctx context.Context, db *pgxpool.Pool, userID string, messageID int64) (BotItem, bool, error) {
	it, ok, err := scanBotItem(db.QueryRow(ctx, `select `+botItemCols+` from items
		where user_id = $1 and (telegram_message_id = $2 or bot_reply_id = $2) limit 1`, userID, messageID))
	return it, ok, wrap("find item by telegram message", err)
}

// AmendItem replaces a record's text and sends it back for processing.
func AmendItem(ctx context.Context, db *pgxpool.Pool, userID, id, rawText string) (bool, error) {
	tag, err := db.Exec(ctx, `update items set raw_text = $3, status = 'new', error = null, updated_at = now()
		where id = $2 and user_id = $1`, userID, id, rawText)
	return err == nil && tag.RowsAffected() > 0, wrap("amend item", err)
}

// SetBotReplyID remembers the bot's "saved" reply, which processing edits into the summary.
func SetBotReplyID(ctx context.Context, db *pgxpool.Pool, userID, id string, messageID int64) error {
	_, err := db.Exec(ctx, `update items set bot_reply_id = $3 where id = $2 and user_id = $1`, userID, id, messageID)
	return wrap("set bot reply id", err)
}

// ConfirmLogin confirms a pending, unexpired web login request for the user.
func ConfirmLogin(ctx context.Context, db *pgxpool.Pool, code, userID string, now time.Time) (bool, error) {
	tag, err := db.Exec(ctx, `update login_requests set status = 'confirmed', user_id = $2
		where code = $1 and status = 'pending' and expires_at > $3`, code, userID, now)
	return err == nil && tag.RowsAffected() == 1, wrap("confirm login", err)
}

// DecideThought keeps or dismisses a thought; title is "" when the thought is gone.
func DecideThought(ctx context.Context, db *pgxpool.Pool, userID, id string, keep bool) (string, error) {
	status := "dismissed"
	if keep {
		status = "kept"
	}
	var title string
	err := db.QueryRow(ctx, `update thoughts set status = $3::thought_status, decided_at = now(), updated_at = now()
		where id = $2 and user_id = $1 returning title`, userID, id, status).Scan(&title)
	if err == pgx.ErrNoRows {
		return "", nil
	}
	return title, wrap("decide thought", err)
}

// ThoughtByMessage is the thought a bot message offered; id is "" when none.
func ThoughtByMessage(ctx context.Context, db *pgxpool.Pool, userID string, messageID int64) (id, title string, err error) {
	err = db.QueryRow(ctx, `select id, title from thoughts where user_id = $1 and telegram_message_id = $2`, userID, messageID).Scan(&id, &title)
	if err == pgx.ErrNoRows {
		return "", "", nil
	}
	return id, title, wrap("thought by message", err)
}

// SetThoughtTakeItem marks a voice record as the pending take of a thought.
func SetThoughtTakeItem(ctx context.Context, db *pgxpool.Pool, userID, id, itemID string) error {
	_, err := db.Exec(ctx, `update thoughts set take_item_id = $3, status = 'kept', decided_at = coalesce(decided_at, now()), updated_at = now()
		where id = $2 and user_id = $1`, userID, id, itemID)
	return wrap("set thought take item", err)
}

// CloseReminder marks a pending or sent reminder done.
func CloseReminder(ctx context.Context, db *pgxpool.Pool, userID, id string) (bool, error) {
	tag, err := db.Exec(ctx, `update reminders set status = 'done'
		where id = $2 and user_id = $1 and status in ('pending', 'sent')`, userID, id)
	return err == nil && tag.RowsAffected() > 0, wrap("close reminder", err)
}

// SnoozeReminder moves a pending or sent reminder to until.
func SnoozeReminder(ctx context.Context, db *pgxpool.Pool, userID, id string, until time.Time) (bool, error) {
	tag, err := db.Exec(ctx, `update reminders set status = 'pending', remind_at = $3
		where id = $2 and user_id = $1 and status in ('pending', 'sent')`, userID, id, until)
	return err == nil && tag.RowsAffected() > 0, wrap("snooze reminder", err)
}
