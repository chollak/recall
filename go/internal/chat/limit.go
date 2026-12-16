package chat

import (
	"context"
	"fmt"
	"time"

	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Hourly caps per user, counted from ai_calls like the Node web app (packages/core
// rate-limit.ts), so they hold across the web and the bot. The agent makes a few model
// turns per question, so its cap counts turns.
var limits = []struct {
	purpose string
	max     int
}{
	{"chat_answer", 30},
	{"chat_agent", 90},
}

const askWindow = time.Hour

// RetryAfter is 0 when the user may ask now, otherwise whole minutes to wait (at least 1).
func RetryAfter(ctx context.Context, db *pgxpool.Pool, userID string, now time.Time) (int, error) {
	wait := 0
	for _, l := range limits {
		n, oldest, err := store.CountAICalls(ctx, db, userID, []string{l.purpose}, now.Add(-askWindow))
		if err != nil {
			return 0, err
		}
		if n < l.max {
			continue
		}
		if oldest.IsZero() {
			oldest = now
		}
		left := oldest.Add(askWindow).Sub(now)
		wait = max(wait, 1, int((left+time.Minute-1)/time.Minute))
	}
	return wait, nil
}

// LimitMessage is the same text the web and the Node bot show.
func LimitMessage(minutes int) string {
	return fmt.Sprintf("Слишком много вопросов за час. Попробуйте через %d мин.", minutes)
}
