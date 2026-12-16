package store

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/chollak/recall/go/internal/digest"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// DigestRecipient is a user the bot can write to.
type DigestRecipient struct {
	UserID     string
	TelegramID int64
	Timezone   string
}

// ListDigestRecipients returns users with Telegram, oldest first.
func ListDigestRecipients(ctx context.Context, db *pgxpool.Pool) ([]DigestRecipient, error) {
	rows, err := db.Query(ctx, `select id, telegram_id, timezone from users
		where telegram_id is not null order by created_at`)
	if err != nil {
		return nil, fmt.Errorf("list digest recipients: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (DigestRecipient, error) {
		var d DigestRecipient
		return d, r.Scan(&d.UserID, &d.TelegramID, &d.Timezone)
	})
}

// ClaimDigest takes the user's digest for the week starting at periodStart; "" when it
// is already taken.
func ClaimDigest(ctx context.Context, db *pgxpool.Pool, userID string, periodStart time.Time) (string, error) {
	var id string
	err := db.QueryRow(ctx, `insert into digests (user_id, period_start) values ($1, $2)
		on conflict (user_id, period_start) do nothing returning id`, userID, periodStart).Scan(&id)
	if err == pgx.ErrNoRows {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("claim digest: %w", err)
	}
	return id, nil
}

// CompleteDigest stores what was sent; empty text means the week was skipped.
func CompleteDigest(ctx context.Context, db *pgxpool.Pool, userID, digestID, text string, itemCount int, sentAt *time.Time) error {
	var t any
	if text != "" {
		t = text
	}
	_, err := db.Exec(ctx, `update digests set text = $3, item_count = $4, sent_at = $5
		where id = $2 and user_id = $1`, userID, digestID, t, itemCount, sentAt)
	if err != nil {
		return fmt.Errorf("complete digest: %w", err)
	}
	return nil
}

// ReleaseDigest drops a claim after a failure, so the next run tries again.
func ReleaseDigest(ctx context.Context, db *pgxpool.Pool, userID, digestID string) error {
	if _, err := db.Exec(ctx, `delete from digests where id = $2 and user_id = $1`, userID, digestID); err != nil {
		return fmt.Errorf("release digest: %w", err)
	}
	return nil
}

// ListItemsForDigest returns ready items saved in [from, to), oldest first, at most 60.
func ListItemsForDigest(ctx context.Context, db *pgxpool.Pool, userID string, from, to time.Time) ([]digest.Item, error) {
	rows, err := db.Query(ctx, `select coalesce(title, ''), coalesce(summary, ''), coalesce(kind::text, '')
		from items where user_id = $1 and status = 'ready' and created_at >= $2 and created_at < $3
		order by created_at limit 60`, userID, from, to)
	if err != nil {
		return nil, fmt.Errorf("list digest items: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (digest.Item, error) {
		var it digest.Item
		return it, r.Scan(&it.Title, &it.Summary, &it.Kind)
	})
}

// ListTopicPagesForLint returns the user's pages, oldest written first, flagged for the
// weekly check of the week [from, to). Mirrors topicLintStats.
func ListTopicPagesForLint(ctx context.Context, db *pgxpool.Pool, userID string, from, to, staleBefore time.Time) ([]digest.Page, error) {
	rows, err := db.Query(ctx, `
		select p.title, p.body, p.written_at, p.created_at,
		  (select count(*) from topic_sources s where s.topic_id = p.id),
		  (select count(*) from topic_links l where l.to_topic_id = p.id),
		  (select count(*) from topics c where c.parent_id = p.id)
		from topics p where p.user_id = $1 order by p.written_at`, userID)
	if err != nil {
		return nil, fmt.Errorf("list topic pages for lint: %w", err)
	}
	in := func(t time.Time) bool { return !t.Before(from) && t.Before(to) }
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (digest.Page, error) {
		var (
			body                       string
			created                    time.Time
			sources, inbound, children int64
			pg                         digest.Page
		)
		if err := r.Scan(&pg.Title, &body, &pg.WrittenAt, &created, &sources, &inbound, &children); err != nil {
			return pg, err
		}
		pg.Updated = in(pg.WrittenAt)
		pg.Created = in(created)
		pg.Disputed = strings.Contains(body, "Противоречие")
		pg.Stale = pg.WrittenAt.Before(staleBefore)
		pg.Thin = sources <= 1 && inbound == 0 && children == 0 && created.Before(from)
		return pg, nil
	})
}
