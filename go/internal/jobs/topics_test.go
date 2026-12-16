package jobs

import (
	"context"
	"io"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

// recordWithThoughts is a record whose thoughts are extracted (kept) but not in pages yet.
func recordWithThoughts(t *testing.T, db *pgxpool.Pool, userID string, titles ...string) (string, []string) {
	t.Helper()
	ctx := context.Background()
	item := readyItem(t, db, userID, "note", "note", "Запись", "Суть", "Текст", time.Now())
	var ids []string
	for _, title := range titles {
		var id string
		if err := db.QueryRow(ctx, `insert into thoughts (user_id, item_id, title, body, status) values ($1, $2, $3, $3 || '.', 'kept') returning id`,
			userID, item, title).Scan(&id); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	if _, err := db.Exec(ctx, `update items set thoughts_at = now() where id = $1`, item); err != nil {
		t.Fatal(err)
	}
	return item, ids
}

func TestUpdateTopics(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	user := itemsUser(t, db, 885003)
	if _, err := db.Exec(ctx, `delete from ai_actions where user_id = $1`, user); err != nil {
		t.Fatal(err)
	}
	tashkent, _ := time.LoadLocation("Asia/Tashkent")
	y, m, d := time.Now().In(tashkent).Date()
	now := time.Date(y, m, d, 4, 0, 0, 0, tashkent) // pages are written at night only
	for _, q := range []string{`delete from topics where user_id = $1`, `update items set topics_at = now() where topics_at is null and $1::uuid is not null`} {
		if _, err := db.Exec(ctx, q, user); err != nil {
			t.Fatal(err)
		}
	}
	log := logx.New(io.Discard, "error", "t")
	null := any(nil)

	// A new page with its citation.
	item, ids := recordWithThoughts(t, db, user, "Скоринг ИП смотрит на оборот")
	f := ai.NewFake().
		RespondWith("route_topics", map[string]any{"updates": []map[string]any{
			{"page": null, "newTitle": "Скоринг", "newSummary": "Как", "parent": null, "thoughts": []int{1}}}}).
		RespondWith("write_topic", map[string]any{"summary": "Как оценивают заёмщиков", "body": "Скоринг ИП смотрит на оборот [1].", "split": nil})
	job := &Topics{DB: db, AI: f, Log: log}
	if n, err := job.Run(ctx, now.Add(8*time.Hour)); err != nil || n != 0 {
		t.Fatalf("daytime run wrote %d, %v", n, err)
	}
	if n, err := job.Run(ctx, now); err != nil || n != 1 {
		t.Fatalf("written %d, %v", n, err)
	}
	var cited string
	if err := db.QueryRow(ctx, `select s.thought_id from topic_sources s join topics p on p.id = s.topic_id
		where p.user_id = $1 and p.title = 'Скоринг' and p.summary = 'Как оценивают заёмщиков' and s.ref = 1`, user).Scan(&cited); err != nil || cited != ids[0] {
		t.Fatalf("source %q %v", cited, err)
	}
	var done bool
	_ = db.QueryRow(ctx, `select topics_at is not null from items where id = $1`, item).Scan(&done)
	if !done {
		t.Error("record not marked")
	}
	if n, _ := job.Run(ctx, now); n != 0 {
		t.Error("a done record is written twice")
	}

	// Appending gets the next citation numbers; a grown subtopic moves onto a child page.
	page, err := store.WriteTopic(ctx, db, user, store.TopicWrite{Title: "Service-credit", Summary: "Продукт", Body: "Старое [1]."}, now)
	if err != nil {
		t.Fatal(err)
	}
	_, old := recordWithThoughts(t, db, user, "Старая мысль")
	_, _ = db.Exec(ctx, `update items set topics_at = now() where user_id = $1`, user)
	if page, err = store.WriteTopic(ctx, db, user, store.TopicWrite{ID: page.ID, Revision: page.Revision, Title: page.Title,
		Summary: page.Summary, Body: page.Body, Sources: map[string]int{old[0]: 1}}, now); err != nil {
		t.Fatal(err)
	}
	recordWithThoughts(t, db, user, "Лимит до 500 млн", "Срок до 3 лет")
	job.AI = ai.NewFake().
		RespondWith("route_topics", map[string]any{"updates": []map[string]any{
			{"page": null, "newTitle": "service-credit", "newSummary": null, "parent": null, "thoughts": []int{1, 2}}}}).
		RespondWith("write_topic", map[string]any{"summary": "Продукт", "body": "Старое [1]. Условия — см. [[Условия]].",
			"split": map[string]any{"title": "Условия", "summary": "Лимиты и сроки", "body": "Лимит [2]. Срок [3]. Старое [1]."}})
	if n, err := job.Run(ctx, now); err != nil || n != 2 {
		t.Fatalf("written %d, %v", n, err)
	}
	var refs, revisions, childRefs, backlinks int
	var childBody, childParent string
	_ = db.QueryRow(ctx, `select count(*) from topic_sources where topic_id = $1`, page.ID).Scan(&refs)
	_ = db.QueryRow(ctx, `select count(*) from topic_revisions where topic_id = $1`, page.ID).Scan(&revisions)
	_ = db.QueryRow(ctx, `select body, parent_id::text, (select count(*) from topic_sources where topic_id = t.id),
		(select count(*) from topic_links where to_topic_id = t.id and from_topic_id = $2)
		from topics t where user_id = $1 and title = 'Условия'`, user, page.ID).Scan(&childBody, &childParent, &childRefs, &backlinks)
	if refs != 3 || revisions != 3 || childBody != "Лимит [2]. Срок [3]. Старое [1]." || childParent != page.ID || childRefs != 3 || backlinks != 1 {
		t.Errorf("refs %d revisions %d child %q parent %v refs %d backlinks %d", refs, revisions, childBody, childParent == page.ID, childRefs, backlinks)
	}

	// Rewrites of one page before a report are one action; «Отменить» goes back to before them.
	var action string
	var n int
	_ = db.QueryRow(ctx, `select count(*), min(id::text) from ai_actions where user_id = $1 and summary = 'Обновил тему «Service-credit»'`, user).Scan(&n, &action)
	if n != 1 {
		t.Fatalf("update actions: %d", n)
	}
	if _, err := store.UndoAction(ctx, db, user, action); err != nil {
		t.Fatal(err)
	}
	var body string
	_ = db.QueryRow(ctx, `select body from topics where id = $1`, page.ID).Scan(&body)
	if body != "Старое [1]." {
		t.Errorf("undone body %q", body)
	}
}
