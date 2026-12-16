package jobs

import (
	"context"
	"log/slog"
	"time"

	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

const mergesPerRun = 20

// MergePeople folds cards found by AI ("Азиз") into the one contact they surely are
// ("Азиз Каримов"). Each merge lands in ai_actions, so the brief reports it and it can be
// undone; an undone pair is never merged again.
func MergePeople(ctx context.Context, db *pgxpool.Pool, log *slog.Logger, _ time.Time) (int, error) {
	pairs, err := store.FindDuplicatePeople(ctx, db, mergesPerRun)
	if err != nil {
		return 0, err
	}
	done := 0
	for _, p := range pairs {
		pctx := logx.With(ctx, logx.Fields{UserID: p.UserID})
		ok, err := store.MergePeople(pctx, db, p)
		if err != nil {
			log.WarnContext(pctx, "people not merged", "dup_id", p.DupID, "keep_id", p.KeepID, "err", err)
			continue
		}
		if ok {
			log.InfoContext(pctx, "people merged", "dup_id", p.DupID, "keep_id", p.KeepID)
			done++
		}
	}
	return done, nil
}
