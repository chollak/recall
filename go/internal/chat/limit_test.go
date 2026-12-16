package chat

import (
	"context"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/store"
)

func TestRetryAfter(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	var user string
	if err := db.QueryRow(ctx, `insert into users (telegram_id) values (888002) on conflict (telegram_id) do update set telegram_id = excluded.telegram_id returning id`).Scan(&user); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `delete from ai_calls where user_id = $1`, user); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	if m, err := RetryAfter(ctx, db, user, now); err != nil || m != 0 {
		t.Fatalf("fresh user: %d %v", m, err)
	}
	// 30 answers, the oldest 50 minutes ago; search calls do not count.
	if _, err := db.Exec(ctx, `insert into ai_calls (user_id, purpose, model, latency_ms, created_at)
		select $1, 'chat_answer', 'm', 1, $2::timestamptz + (g || ' seconds')::interval from generate_series(0, 29) g`,
		user, now.Add(-50*time.Minute)); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `insert into ai_calls (user_id, purpose, model, latency_ms) values ($1, 'search_query', 'm', 1)`, user); err != nil {
		t.Fatal(err)
	}
	m, err := RetryAfter(ctx, db, user, now)
	if err != nil || m != 10 {
		t.Fatalf("over limit: %d %v", m, err)
	}
	if LimitMessage(m) != "Слишком много вопросов за час. Попробуйте через 10 мин." {
		t.Error(LimitMessage(m))
	}
}
