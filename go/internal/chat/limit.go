package chat

import (
	"context"
	"fmt"
	"time"

	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Questions a user may ask per hour, counted from ai_calls like the Node web app
// (packages/core rate-limit.ts), so the cap holds across the web and the bot.
const (
	askLimit  = 30
	askWindow = time.Hour
)

// RetryAfter is 0 when the user may ask now, otherwise whole minutes to wait (at least 1).
func RetryAfter(ctx context.Context, db *pgxpool.Pool, userID string, now time.Time) (int, error) {
	n, oldest, err := store.CountAICalls(ctx, db, userID, []string{"chat_answer"}, now.Add(-askWindow))
	if err != nil {
		return 0, err
	}
	if n < askLimit {
		return 0, nil
	}
	if oldest.IsZero() {
		oldest = now
	}
	wait := oldest.Add(askWindow).Sub(now)
	return max(1, int((wait+time.Minute-1)/time.Minute)), nil
}

// LimitMessage is the same text the web and the Node bot show.
func LimitMessage(minutes int) string {
	return fmt.Sprintf("Слишком много вопросов за час. Попробуйте через %d мин.", minutes)
}
