package jobs

import (
	"context"
	"time"

	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
)

// indexPerRun: ready records without chunks indexed per minute; new ones are indexed while
// they are processed, so this only catches the old and the seeded.
const indexPerRun = 20

// IndexBackfill indexes ready records that have no chunks yet. Mirrors the index backfill in
// the Node worker's sweep; a record that fails is logged and tried again next minute.
func IndexBackfill(ctx context.Context, d ItemDeps, _ time.Time) (int, error) {
	list, err := store.ListUnindexedItems(ctx, d.DB, indexPerRun)
	if err != nil {
		return 0, err
	}
	done := 0
	for _, u := range list {
		ictx := logx.With(ctx, logx.Fields{UserID: u.UserID, ItemID: u.ID})
		if _, err := indexItem(ictx, d, u.Item, u.Title, u.Summary, u.Text); err != nil {
			d.Log.WarnContext(ictx, "record not indexed", "err", err)
			continue
		}
		done++
	}
	return done, nil
}
