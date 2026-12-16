package jobs

import (
	"context"
	"io"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
)

func TestMergePeople(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	var user string
	if err := db.QueryRow(ctx, `insert into users (telegram_id) values (888011) on conflict (telegram_id) do update set telegram_id = excluded.telegram_id returning id`).Scan(&user); err != nil {
		t.Fatal(err)
	}
	_, _ = db.Exec(ctx, `delete from people where user_id = $1`, user)
	_, _ = db.Exec(ctx, `insert into people (user_id, name, source) values ($1, 'Лола', 'manual'), ($1, 'Лола Азимова', 'icloud')`, user)
	log := logx.New(io.Discard, "error", "t")
	n, err := MergePeople(ctx, db, log, time.Now())
	if err != nil || n < 1 {
		t.Fatalf("merged %d %v", n, err)
	}
	var left int
	_ = db.QueryRow(ctx, `select count(*) from people where user_id = $1`, user).Scan(&left)
	if left != 1 {
		t.Errorf("cards left: %d", left)
	}
	if n, _ := MergePeople(ctx, db, log, time.Now()); n != 0 {
		t.Errorf("second pass merged %d", n)
	}
}
