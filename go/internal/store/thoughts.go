package store

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ThoughtSource is a ready record as thought extraction needs it.
type ThoughtSource struct {
	ID, UserID, Type, Kind string
	Title, Summary, Text   string
	CreatedAt              time.Time
}

// ItemRef names a record and its owner.
type ItemRef struct{ ID, UserID string }

// ListItemsWithoutThoughts returns ready records whose thoughts were never extracted, oldest
// first, skipping the ids in skip (records that failed recently). Mirrors listItemsWithoutThoughts.
func ListItemsWithoutThoughts(ctx context.Context, db *pgxpool.Pool, skip []string, limit int) ([]ItemRef, error) {
	if skip == nil {
		skip = []string{}
	}
	rows, err := db.Query(ctx, `select id, user_id from items
		where status = 'ready' and thoughts_at is null and not (id::text = any($1))
		order by created_at limit $2`, skip, limit)
	if err != nil {
		return nil, fmt.Errorf("list items without thoughts: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (ItemRef, error) {
		var it ItemRef
		return it, r.Scan(&it.ID, &it.UserID)
	})
}

// GetThoughtSource reads a record still waiting for thoughts; ok is false when it is gone,
// not ready or already done.
func GetThoughtSource(ctx context.Context, db *pgxpool.Pool, userID, id string) (ThoughtSource, bool, error) {
	s := ThoughtSource{ID: id, UserID: userID}
	err := db.QueryRow(ctx, `select type::text, coalesce(kind::text, ''), coalesce(title, ''), coalesce(summary, ''),
			coalesce(clean_text, raw_text, summary, ''), created_at
		from items where id = $2 and user_id = $1 and status = 'ready' and thoughts_at is null`, userID, id).
		Scan(&s.Type, &s.Kind, &s.Title, &s.Summary, &s.Text, &s.CreatedAt)
	if err == pgx.ErrNoRows {
		return ThoughtSource{}, false, nil
	}
	if err != nil {
		return ThoughtSource{}, false, fmt.Errorf("get thought source: %w", err)
	}
	return s, true, nil
}

// FindThoughtByTakeItem is the thought this voice record answers; id is "" when none.
func FindThoughtByTakeItem(ctx context.Context, db *pgxpool.Pool, userID, itemID string) (id, title string, err error) {
	err = db.QueryRow(ctx, `select id, title from thoughts where user_id = $1 and take_item_id = $2 limit 1`, userID, itemID).Scan(&id, &title)
	if err == pgx.ErrNoRows {
		return "", "", nil
	}
	if err != nil {
		return "", "", fmt.Errorf("find thought by take item: %w", err)
	}
	return id, title, nil
}

// SetThoughtTake saves the person's opinion; a thought with an opinion is kept.
func SetThoughtTake(ctx context.Context, db *pgxpool.Pool, userID, id, take string) error {
	_, err := db.Exec(ctx, `update thoughts set user_take = nullif(btrim($3), ''), take_item_id = null, status = 'kept',
		decided_at = coalesce(decided_at, now()), updated_at = now() where id = $2 and user_id = $1`, userID, id, take)
	return wrap("set thought take", err)
}

// SimilarThought is an older thought close to a record.
type SimilarThought struct {
	ID, Title, Body string
	Score           float64
}

// FindSimilarThoughts returns the user's kept and proposed thoughts closest to v, cosine
// similarity ≥ minScore, leaving out the record's own thoughts.
func FindSimilarThoughts(ctx context.Context, db *pgxpool.Pool, userID, excludeItemID string, v []float32, limit int, minScore float64) ([]SimilarThought, error) {
	rows, err := db.Query(ctx, `select id, title, body, score from (
			select id, title, body, 1 - (embedding <=> $2::vector) as score from thoughts
			where user_id = $1 and status <> 'dismissed' and item_id <> $3 and embedding is not null) t
		where score >= $4 order by score desc limit $5`, userID, Vector(v), excludeItemID, minScore, limit)
	if err != nil {
		return nil, fmt.Errorf("find similar thoughts: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (SimilarThought, error) {
		var s SimilarThought
		return s, r.Scan(&s.ID, &s.Title, &s.Body, &s.Score)
	})
}

// NewThought is one thought to store; Embedding may be empty.
type NewThought struct {
	Title, Body, Quote string
	Kept               bool
	Embedding          []float32
}

// ThoughtLink relates two thoughts; it is stored in both directions.
type ThoughtLink struct {
	FromID, ToID, Relation string
	Score                  float64
}

// SaveItemThoughts stores a record's thoughts and marks the record done, in one transaction.
// links gets the new ids (in rows order) and returns the links to store; returns the ids.
func SaveItemThoughts(ctx context.Context, db *pgxpool.Pool, userID, itemID string, rows []NewThought, links func(ids []string) []ThoughtLink) ([]string, error) {
	var ids []string
	err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		for _, r := range rows {
			var vec *string
			if len(r.Embedding) > 0 {
				s := Vector(r.Embedding)
				vec = &s
			}
			status, decided := "proposed", "null"
			if r.Kept {
				status, decided = "kept", "now()"
			}
			var id string
			if err := tx.QueryRow(ctx, `insert into thoughts (user_id, item_id, title, body, quote, status, embedding, decided_at)
				values ($1, $2, $3, $4, nullif($5, ''), $6::thought_status, $7::vector, `+decided+`) returning id`,
				userID, itemID, r.Title, r.Body, r.Quote, status, vec).Scan(&id); err != nil {
				return err
			}
			ids = append(ids, id)
		}
		if links != nil {
			for _, l := range links(ids) {
				if l.FromID == l.ToID {
					continue
				}
				for _, pair := range [][2]string{{l.FromID, l.ToID}, {l.ToID, l.FromID}} {
					if _, err := tx.Exec(ctx, `insert into thought_links (from_thought_id, to_thought_id, relation, score)
						values ($1, $2, $3::thought_relation, $4)
						on conflict (from_thought_id, to_thought_id) do update set relation = excluded.relation, score = excluded.score`,
						pair[0], pair[1], l.Relation, l.Score); err != nil {
						return err
					}
				}
			}
		}
		_, err := tx.Exec(ctx, `update items set thoughts_at = now() where id = $2 and user_id = $1`, userID, itemID)
		return err
	})
	if err != nil {
		return nil, fmt.Errorf("save item thoughts: %w", err)
	}
	return ids, nil
}

// SetThoughtMessageID remembers the bot message that offers a thought.
func SetThoughtMessageID(ctx context.Context, db *pgxpool.Pool, userID, id string, messageID int64) error {
	_, err := db.Exec(ctx, `update thoughts set telegram_message_id = $3 where id = $2 and user_id = $1`, userID, id, messageID)
	return wrap("set thought message id", err)
}
