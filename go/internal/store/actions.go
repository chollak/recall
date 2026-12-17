package store

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Action is one automatic change not yet shown to the owner.
type Action struct {
	ID, Summary string
}

// UnreportedActions lists the user's automatic changes not yet in a report, oldest first.
func UnreportedActions(ctx context.Context, db *pgxpool.Pool, userID string, limit int) ([]Action, error) {
	rows, err := db.Query(ctx, `select id, summary from ai_actions
		where user_id = $1 and reported_at is null and undone_at is null order by created_at limit $2`, userID, limit)
	if err != nil {
		return nil, fmt.Errorf("unreported actions: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Action, error) {
		var a Action
		return a, r.Scan(&a.ID, &a.Summary)
	})
}

// MarkActionsReported stamps actions as shown in a report.
func MarkActionsReported(ctx context.Context, db *pgxpool.Pool, userID string, ids []string) error {
	_, err := db.Exec(ctx, `update ai_actions set reported_at = now() where user_id = $1 and id = any($2)`, userID, ids)
	if err != nil {
		return fmt.Errorf("mark actions reported: %w", err)
	}
	return nil
}

// ActionExists says whether the user has this action, undone or not.
func ActionExists(ctx context.Context, db *pgxpool.Pool, userID, actionID string) (bool, error) {
	var ok bool
	err := db.QueryRow(ctx, `select exists (select 1 from ai_actions where id = $1 and user_id = $2)`, actionID, userID).Scan(&ok)
	return ok, wrap("action exists", err)
}
