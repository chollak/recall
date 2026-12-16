package store

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/chollak/recall/go/internal/profile"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ProfileDue is a user whose owner profile should be rewritten.
type ProfileDue struct {
	UserID    string
	Profile   string
	ProfileAt *time.Time
}

// ListUsersDueProfile returns users whose profile is older than olderThan (or never
// written) and who wrote at least minNotes ready notes or voice messages since, oldest
// profile first. Mirrors listUsersDueProfile.
func ListUsersDueProfile(ctx context.Context, db *pgxpool.Pool, olderThan time.Time, minNotes, limit int) ([]ProfileDue, error) {
	rows, err := db.Query(ctx, `
		select u.id, coalesce(u.profile, ''), u.profile_at from users u
		where (u.profile_at is null or u.profile_at < $1)
		  and (select count(*) from items i
		       where i.user_id = u.id and i.type in ('note', 'voice') and i.status = 'ready'
		         and (u.profile_at is null or i.created_at > u.profile_at)) >= $2
		order by u.profile_at asc nulls first
		limit $3`, olderThan, minNotes, limit)
	if err != nil {
		return nil, fmt.Errorf("list users due profile: %w", err)
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (ProfileDue, error) {
		var d ProfileDue
		return d, r.Scan(&d.UserID, &d.Profile, &d.ProfileAt)
	})
}

// ListOwnNotesSince returns the user's ready notes and voice messages written after since
// (all when nil), newest first; empty texts are skipped.
func ListOwnNotesSince(ctx context.Context, db *pgxpool.Pool, userID string, since *time.Time, limit int) ([]profile.Note, error) {
	rows, err := db.Query(ctx, `
		select created_at, coalesce(clean_text, raw_text, summary, '') from items
		where user_id = $1 and type in ('note', 'voice') and status = 'ready'
		  and ($2::timestamptz is null or created_at > $2)
		order by created_at desc limit $3`, userID, since, limit)
	if err != nil {
		return nil, fmt.Errorf("list own notes: %w", err)
	}
	notes, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (profile.Note, error) {
		var n profile.Note
		err := r.Scan(&n.CreatedAt, &n.Text)
		n.Text = strings.TrimSpace(n.Text)
		return n, err
	})
	if err != nil {
		return nil, fmt.Errorf("list own notes: %w", err)
	}
	kept := notes[:0]
	for _, n := range notes {
		if n.Text != "" {
			kept = append(kept, n)
		}
	}
	return kept, nil
}

// SetProfile saves the profile (empty clears it, longer than profile.MaxChars is cut)
// and stamps when it was written.
func SetProfile(ctx context.Context, db *pgxpool.Pool, userID, text string, at time.Time) error {
	var p any
	if t := profile.Cut(strings.TrimSpace(text), profile.MaxChars); t != "" {
		p = t
	}
	if _, err := db.Exec(ctx, `update users set profile = $2, profile_at = $3 where id = $1`, userID, p, at); err != nil {
		return fmt.Errorf("set profile: %w", err)
	}
	return nil
}
