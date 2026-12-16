package jobs

import (
	"context"
	"log/slog"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/profile"
	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	// ProfileEvery is how often a profile may be rewritten.
	ProfileEvery = 7 * 24 * time.Hour
	// ProfileMinNotes: fewer new own notes than this is not worth a rewrite.
	ProfileMinNotes = 3
	// profilesPerRun keeps one run short; it runs every minute, so the backlog clears anyway.
	profilesPerRun = 2
)

// RefreshProfiles rewrites the owner profile of users whose profile is a week old (or
// missing) and who wrote enough notes since. The stamp moves even when nothing changed,
// so an unchanged profile waits another week. A failure is logged and retried next run.
func RefreshProfiles(ctx context.Context, db *pgxpool.Pool, p ai.Provider, log *slog.Logger, now time.Time) (int, error) {
	due, err := store.ListUsersDueProfile(ctx, db, now.Add(-ProfileEvery), ProfileMinNotes, profilesPerRun)
	if err != nil {
		return 0, err
	}
	changed := 0
	for _, u := range due {
		uctx := logx.With(ctx, logx.Fields{UserID: u.UserID})
		notes, err := store.ListOwnNotesSince(uctx, db, u.UserID, u.ProfileAt, 40)
		if err != nil {
			return changed, err
		}
		next, err := profile.Compose(uctx, p, u.UserID, u.Profile, notes)
		if err != nil {
			log.WarnContext(uctx, "owner profile not refreshed", "err", err)
			continue
		}
		text := u.Profile
		if next != "" {
			text = next
			changed++
		}
		if err := store.SetProfile(uctx, db, u.UserID, text, now); err != nil {
			return changed, err
		}
	}
	return changed, nil
}
