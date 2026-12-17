package store

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// EvalCandidate is a record that can get a test question.
type EvalCandidate struct{ ItemID, Title, Summary string }

// EvalQuestion is one test question and the record it should find.
type EvalQuestion struct{ ItemID, Question string }

// UsersDueEval are users with ready records and no search check in the last week.
func UsersDueEval(ctx context.Context, db *pgxpool.Pool, now time.Time) ([]string, error) {
	rows, err := db.Query(ctx, `select u.id from users u
		where exists (select 1 from items i where i.user_id = u.id and i.status = 'ready' and i.summary is not null)
		  and not exists (select 1 from eval_runs r where r.user_id = u.id and r.created_at > $1::timestamptz - interval '7 days')`, now)
	if err != nil {
		return nil, fmt.Errorf("users due eval: %w", err)
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// EvalCandidates are ready records with a summary that have no question yet, at random.
func EvalCandidates(ctx context.Context, db *pgxpool.Pool, userID string, limit int) ([]EvalCandidate, error) {
	rows, err := db.Query(ctx, `select i.id, coalesce(i.title, ''), i.summary from items i
		where i.user_id = $1 and i.status = 'ready' and i.summary is not null
		  and not exists (select 1 from eval_questions q where q.item_id = i.id)
		order by random() limit $2`, userID, limit)
	if err != nil {
		return nil, fmt.Errorf("eval candidates: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (EvalCandidate, error) {
		var c EvalCandidate
		return c, r.Scan(&c.ItemID, &c.Title, &c.Summary)
	})
}

// AddEvalQuestion stores a test question for a record of the user.
func AddEvalQuestion(ctx context.Context, db *pgxpool.Pool, userID, itemID, question string) error {
	_, err := db.Exec(ctx, `insert into eval_questions (user_id, item_id, question)
		select $1, id, $3 from items where id = $2 and user_id = $1 on conflict do nothing`, userID, itemID, question)
	return wrap("add eval question", err)
}

// EvalQuestions is the user's test set.
func EvalQuestions(ctx context.Context, db *pgxpool.Pool, userID string) ([]EvalQuestion, error) {
	rows, err := db.Query(ctx, `select item_id, question from eval_questions where user_id = $1 order by created_at`, userID)
	if err != nil {
		return nil, fmt.Errorf("eval questions: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (EvalQuestion, error) {
		var q EvalQuestion
		return q, r.Scan(&q.ItemID, &q.Question)
	})
}

// SaveEvalRun records one check.
func SaveEvalRun(ctx context.Context, db *pgxpool.Pool, userID string, questions int, hit1, hit5, mrr float64, at time.Time) error {
	_, err := db.Exec(ctx, `insert into eval_runs (user_id, questions, hit_at_1, hit_at_5, mrr, created_at)
		values ($1, $2, $3, $4, $5, $6)`, userID, questions, hit1, hit5, mrr, at)
	return wrap("save eval run", err)
}
