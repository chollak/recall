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

func TestRefreshProfiles(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	log := logx.New(io.Discard, "error", "t")
	now := time.Date(2033, 5, 1, 12, 0, 0, 0, time.UTC)
	// Other tests' users must not be due: give everyone a fresh profile stamp first.
	if _, err := db.Exec(ctx, `update users set profile_at = $1`, now); err != nil {
		t.Fatal(err)
	}
	var writer, few string
	for _, u := range []struct {
		tg    int64
		id    *string
		notes int
	}{{883001, &writer, 3}, {883002, &few, 2}} {
		if err := db.QueryRow(ctx, `insert into users (telegram_id) values ($1)
			on conflict (telegram_id) do update set telegram_id = $1 returning id`, u.tg).Scan(u.id); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(ctx, `delete from items where user_id = $1`, *u.id); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(ctx, `update users set profile = 'Кто: старый.', profile_at = $2 where id = $1`, *u.id, now.Add(-8*24*time.Hour)); err != nil {
			t.Fatal(err)
		}
		for i := 0; i < u.notes; i++ {
			if _, err := db.Exec(ctx, `insert into items (user_id, type, status, raw_text, created_at)
				values ($1, 'note', 'ready', 'Работаю над Recall', $2)`, *u.id, now.Add(-time.Duration(i+1)*time.Hour)); err != nil {
				t.Fatal(err)
			}
		}
	}

	if _, err := RefreshProfiles(ctx, db, ai.NewFake(), log, now); err != nil {
		t.Fatal(err)
	}
	var at time.Time
	_ = db.QueryRow(ctx, `select profile_at from users where id = $1`, writer).Scan(&at)
	if at.Equal(now) {
		t.Fatal("an AI failure must not move the stamp")
	}

	f := ai.NewFake().RespondWith("compose_profile", map[string]any{"changed": true, "profile": "Кто: автор Recall."})
	n, err := RefreshProfiles(ctx, db, f, log, now)
	if err != nil || n != 1 {
		t.Fatalf("changed %d, %v", n, err)
	}
	var p string
	_ = db.QueryRow(ctx, `select profile, profile_at from users where id = $1`, writer).Scan(&p, &at)
	if p != "Кто: автор Recall." || !at.Equal(now) {
		t.Fatalf("profile %q at %v", p, at)
	}
	_ = db.QueryRow(ctx, `select profile from users where id = $1`, few).Scan(&p)
	if p != "Кто: старый." {
		t.Fatal("two notes are not enough for a rewrite")
	}
	if n, _ := RefreshProfiles(ctx, db, f, log, now); n != 0 {
		t.Fatal("rewritten twice in a week")
	}
}
