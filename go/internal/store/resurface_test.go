package store

import (
	"context"
	"reflect"
	"testing"
	"time"
)

func TestPickThoughtsToResurface(t *testing.T) {
	db := TestPool(t)
	ctx := context.Background()
	var user, item string
	if err := db.QueryRow(ctx, `insert into users (telegram_id) values (888020) on conflict (telegram_id) do update set telegram_id = excluded.telegram_id returning id`).Scan(&user); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `delete from items where user_id = $1`, user); err != nil {
		t.Fatal(err)
	}
	_ = db.QueryRow(ctx, `insert into items (user_id, type, status, title) values ($1, 'note', 'ready', 'Запись') returning id`, user).Scan(&item)
	now := time.Date(2026, 12, 16, 9, 0, 0, 0, time.UTC)
	day := 24 * time.Hour
	thought := func(title string, age time.Duration, shown *time.Duration, count int, take string) string {
		var id string
		var last *time.Time
		if shown != nil {
			at := now.Add(-*shown)
			last = &at
		}
		if err := db.QueryRow(ctx, `insert into thoughts (user_id, item_id, title, body, status, created_at, last_shown_at, show_count, user_take)
			values ($1, $2, $3, '.', 'kept', $4, $5, $6, nullif($7, '')) returning id`,
			user, item, title, now.Add(-age), last, count, take).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	d := func(n int) *time.Duration { v := time.Duration(n) * day; return &v }
	thought("свежая", day, nil, 0, "")                  // younger than two days
	never := thought("ни разу", 5*day, nil, 0, "")      // never shown: due, 5/3 overdue
	thought("рано", 60*day, d(5), 2, "")                // shown twice, next after 6 days
	old := thought("давно", 200*day, d(30), 3, "")      // due after 12 days: 2.5 overdue
	thought("с мнением", 200*day, d(10), 2, "моё")      // take doubles 6 → 12 days: not due
	capped := thought("потолок", 400*day, d(95), 9, "") // 90-day cap: just due
	got, err := PickThoughtsToResurface(ctx, db, user, now, 5)
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, th := range got {
		ids = append(ids, th.ID)
	}
	if want := []string{old, never, capped}; !reflect.DeepEqual(ids, want) {
		t.Errorf("got %v, want %v", ids, want)
	}
}
