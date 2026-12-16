package jobs

import (
	"context"
	"io"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
)

func TestIndexBackfill(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	user := itemsUser(t, db, 885004)
	// Only this test's record is without chunks.
	if _, err := db.Exec(ctx, `delete from items where status = 'ready' and not exists (select 1 from chunks c where c.item_id = items.id)`); err != nil {
		t.Fatal(err)
	}
	id := readyItem(t, db, user, "note", "note", "Старая запись", "Суть", "Текст старой записи", time.Now())
	d := ItemDeps{DB: db, AI: ai.NewFake(), Log: logx.New(io.Discard, "error", "t")}
	if n, err := IndexBackfill(ctx, d, time.Now()); err != nil || n != 1 {
		t.Fatalf("indexed %d, %v", n, err)
	}
	var chunks int
	_ = db.QueryRow(ctx, `select count(*) from chunks where item_id = $1`, id).Scan(&chunks)
	if chunks != 1 {
		t.Errorf("chunks %d", chunks)
	}
	if n, _ := IndexBackfill(ctx, d, time.Now()); n != 0 {
		t.Error("an indexed record is indexed again")
	}
}
