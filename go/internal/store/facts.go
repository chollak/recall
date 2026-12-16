package store

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// TopicFact is a dated statement on a page. Ended is zero while the fact is current.
type TopicFact struct {
	ID, Statement   string
	Observed, Ended time.Time
	Ref             int // the citation of its source thought on this page, 0 if gone
}

// FactWrite is a new fact for a page; Replaces are ids of current facts it makes out of date.
type FactWrite struct {
	Statement, ThoughtID string
	Observed             time.Time
	Replaces             []string
}

// TopicFacts are the page's facts, oldest observation first, current and past.
func TopicFacts(ctx context.Context, db *pgxpool.Pool, userID, topicID string) ([]TopicFact, error) {
	rows, err := db.Query(ctx, `select f.id, f.statement, f.observed_at, f.superseded_at, coalesce(s.ref, 0)
		from topic_facts f left join topic_sources s on s.topic_id = f.topic_id and s.thought_id = f.thought_id
		where f.user_id = $1 and f.topic_id = $2 order by f.observed_at, f.created_at`, userID, topicID)
	if err != nil {
		return nil, fmt.Errorf("topic facts: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (TopicFact, error) {
		var f TopicFact
		var ended *time.Time
		err := r.Scan(&f.ID, &f.Statement, &f.Observed, &ended, &f.Ref)
		if ended != nil {
			f.Ended = *ended
		}
		return f, err
	})
}

// writeFacts adds a page's new facts and ends the ones they replace, inside WriteTopic.
func writeFacts(ctx context.Context, tx pgx.Tx, userID, topicID string, facts []FactWrite, now time.Time) error {
	for _, f := range facts {
		var id string
		// The source must be the user's own thought.
		err := tx.QueryRow(ctx, `insert into topic_facts (user_id, topic_id, statement, observed_at, thought_id, item_id)
			select $1, $2, $3, $4, t.id, t.item_id from thoughts t where t.id = $5 and t.user_id = $1
			returning id`, userID, topicID, f.Statement, f.Observed, f.ThoughtID).Scan(&id)
		if err == pgx.ErrNoRows {
			continue
		}
		if err != nil {
			return fmt.Errorf("insert topic fact: %w", err)
		}
		if len(f.Replaces) == 0 {
			continue
		}
		if _, err := tx.Exec(ctx, `update topic_facts set superseded_at = $5, superseded_by = $4
			where user_id = $1 and topic_id = $2 and id = any($3) and superseded_at is null`,
			userID, topicID, f.Replaces, id, now); err != nil {
			return fmt.Errorf("supersede topic facts: %w", err)
		}
	}
	return nil
}

// undoFacts drops the facts written since the page's revision `since` and brings back
// the ones they ended, when an automatic page rewrite is undone.
func undoFacts(ctx context.Context, tx pgx.Tx, userID, topicID string, since int) error {
	var at time.Time
	err := tx.QueryRow(ctx, `select created_at from topic_revisions where user_id = $1 and topic_id = $2 and revision = $3`,
		userID, topicID, since).Scan(&at)
	if err == pgx.ErrNoRows {
		return nil
	}
	if err != nil {
		return fmt.Errorf("undo facts: %w", err)
	}
	if _, err := tx.Exec(ctx, `update topic_facts set superseded_at = null, superseded_by = null
		where user_id = $1 and topic_id = $2 and superseded_by in (
			select id from topic_facts where user_id = $1 and topic_id = $2 and created_at >= $3)`, userID, topicID, at); err != nil {
		return fmt.Errorf("undo facts: %w", err)
	}
	_, err = tx.Exec(ctx, `delete from topic_facts where user_id = $1 and topic_id = $2 and created_at >= $3`, userID, topicID, at)
	return wrap("undo facts", err)
}
