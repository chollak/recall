package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// TokenPrefix marks Recall tokens, so a leaked one is easy to recognise.
const TokenPrefix = "rcl_"

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// CreateAPIToken makes a personal token and returns it; only its hash is stored. Earlier
// tokens with the same name are revoked, so «/mcp» again replaces the old token.
func CreateAPIToken(ctx context.Context, db *pgxpool.Pool, userID, name string) (string, error) {
	raw := make([]byte, 24)
	if _, err := rand.Read(raw); err != nil {
		return "", fmt.Errorf("token: %w", err)
	}
	token := TokenPrefix + hex.EncodeToString(raw)
	err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `update api_tokens set revoked_at = now()
			where user_id = $1 and name = $2 and revoked_at is null`, userID, name); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `insert into api_tokens (user_id, name, token_hash) values ($1, $2, $3)`, userID, name, hashToken(token))
		return err
	})
	return token, wrap("create api token", err)
}

// RevokeAPITokens turns off all of the user's tokens with this name; it returns how many.
func RevokeAPITokens(ctx context.Context, db *pgxpool.Pool, userID, name string) (int64, error) {
	tag, err := db.Exec(ctx, `update api_tokens set revoked_at = now() where user_id = $1 and name = $2 and revoked_at is null`, userID, name)
	return tag.RowsAffected(), wrap("revoke api tokens", err)
}

// UserByAPIToken is the owner of a live token, or "" when it is unknown or revoked.
func UserByAPIToken(ctx context.Context, db *pgxpool.Pool, token string, now time.Time) (string, error) {
	var user string
	err := db.QueryRow(ctx, `update api_tokens set last_used_at = $2
		where token_hash = $1 and revoked_at is null returning user_id`, hashToken(token), now).Scan(&user)
	if err == pgx.ErrNoRows {
		return "", nil
	}
	return user, wrap("user by api token", err)
}
