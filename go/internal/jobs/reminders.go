package jobs

import (
	"context"
	"fmt"
	"log/slog"
	"time"
	"unicode/utf8"

	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/chollak/recall/go/internal/telegram"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Sender is the part of the Telegram client the jobs use.
type Sender interface {
	Send(ctx context.Context, chatID int64, text string, buttons [][]telegram.Button) (int64, error)
}

const previewChars = 600

// ReminderText matches the Node worker's text: title, then the record if it says more.
func ReminderText(title, text *string) string {
	t := "запись"
	if title != nil && *title != "" {
		t = *title
	}
	out := "⏰ Напоминание: " + t
	if text != nil && *text != "" && *text != t {
		body := *text
		if utf8.RuneCountInString(body) > previewChars {
			body = string([]rune(body)[:previewChars])
		}
		out += "\n\n" + body
	}
	return out
}

// ReminderButtons are handled by the bot as `rem:<action>:<reminder id>`.
func ReminderButtons(id string) [][]telegram.Button {
	return [][]telegram.Button{{
		{Text: "✅ Готово", Data: "rem:done:" + id},
		{Text: "Через час", Data: "rem:hour:" + id},
		{Text: "Завтра", Data: "rem:day:" + id},
	}}
}

// DeliverReminders sends every due reminder; a failed send is released and retried next run.
func DeliverReminders(ctx context.Context, db *pgxpool.Pool, tg Sender, log *slog.Logger, now time.Time) (int, error) {
	due, err := store.ClaimDueReminders(ctx, db, now, 50)
	if err != nil {
		return 0, err
	}
	sent := 0
	for _, r := range due {
		if r.TelegramID == nil {
			continue // web-only user: nothing to send to yet
		}
		rctx := logx.With(ctx, logx.Fields{UserID: r.UserID})
		if _, err := tg.Send(rctx, *r.TelegramID, ReminderText(r.Title, r.Text), ReminderButtons(r.ReminderID)); err != nil {
			log.WarnContext(rctx, "reminder send failed, will retry", "reminder_id", r.ReminderID, "err", err)
			if relErr := store.ReleaseReminder(rctx, db, r.UserID, r.ReminderID); relErr != nil {
				return sent, fmt.Errorf("after failed send: %w", relErr)
			}
			continue
		}
		sent++
	}
	return sent, nil
}
