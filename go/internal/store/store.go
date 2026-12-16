// Package store opens the shared Postgres database. The schema and migrations are owned by
// packages/db (Drizzle); this package only reads and writes the existing tables, and every
// query filters by user_id.
package store

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// MaxConns keeps the pool small: the VPS is shared, and the web app has its own pool.
const MaxConns = 4

// Open connects, checks the connection and returns a small pool.
func Open(ctx context.Context, databaseURL string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse DATABASE_URL: %w", err)
	}
	cfg.MaxConns = MaxConns
	cfg.MaxConnIdleTime = 5 * time.Minute
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}
	pingCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := pool.Ping(pingCtx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping database: %w", err)
	}
	return pool, nil
}

// AICall is one row of ai_calls: what an AI request cost and how long it took.
type AICall struct {
	UserID    string // empty for calls not tied to a user
	Purpose   string
	Model     string
	TokensIn  int
	TokensOut int
	CostUSD   float64
	LatencyMs int
}

// RecordAICall writes one ai_calls row, the same table the Node apps write.
func RecordAICall(ctx context.Context, db *pgxpool.Pool, c AICall) error {
	var userID any
	if c.UserID != "" {
		userID = c.UserID
	}
	_, err := db.Exec(ctx,
		`insert into ai_calls (user_id, purpose, model, tokens_in, tokens_out, cost_usd, latency_ms)
		 values ($1, $2, $3, $4, $5, $6, $7)`,
		userID, c.Purpose, c.Model, c.TokensIn, c.TokensOut, fmt.Sprintf("%.6f", c.CostUSD), c.LatencyMs)
	if err != nil {
		return fmt.Errorf("record ai call: %w", err)
	}
	return nil
}
