package store

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ReminderDelivery is one due reminder with what is needed to send it.
type ReminderDelivery struct {
	ReminderID string
	UserID     string
	TelegramID *int64 // nil for web-only users
	Timezone   string
	Title      *string
	Text       *string
}

// ClaimDueReminders marks due reminders sent in one statement (rows locked with SKIP LOCKED),
// so the Node worker and this program never send one reminder twice while both run.
func ClaimDueReminders(ctx context.Context, db *pgxpool.Pool, now time.Time, limit int) ([]ReminderDelivery, error) {
	rows, err := db.Query(ctx, `
		with due as (
			select id from reminders
			where status = 'pending' and remind_at <= $1
			order by remind_at
			limit $2
			for update skip locked
		), claimed as (
			update reminders r set status = 'sent'
			from due where r.id = due.id
			returning r.id, r.user_id, r.item_id
		)
		select c.id, c.user_id, u.telegram_id, u.timezone, i.title, coalesce(i.clean_text, i.raw_text)
		from claimed c
		join items i on i.id = c.item_id and i.user_id = c.user_id
		join users u on u.id = c.user_id`, now, limit)
	if err != nil {
		return nil, fmt.Errorf("claim due reminders: %w", err)
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (ReminderDelivery, error) {
		var r ReminderDelivery
		err := row.Scan(&r.ReminderID, &r.UserID, &r.TelegramID, &r.Timezone, &r.Title, &r.Text)
		return r, err
	})
}

// ReleaseReminder puts a reminder whose send failed back to pending, for the next run.
func ReleaseReminder(ctx context.Context, db *pgxpool.Pool, userID, reminderID string) error {
	_, err := db.Exec(ctx,
		`update reminders set status = 'pending' where id = $1 and user_id = $2 and status = 'sent'`,
		reminderID, userID)
	if err != nil {
		return fmt.Errorf("release reminder: %w", err)
	}
	return nil
}
