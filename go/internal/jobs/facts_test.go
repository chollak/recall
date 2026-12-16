package jobs

import (
	"context"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
)

func TestTopicFactsAndHistory(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	user := itemsUser(t, db, 885004)
	for _, q := range []string{`delete from ai_actions where user_id = $1`, `delete from topics where user_id = $1`} {
		if _, err := db.Exec(ctx, q, user); err != nil {
			t.Fatal(err)
		}
	}
	tashkent, _ := time.LoadLocation("Asia/Tashkent")
	y, m, d := time.Now().In(tashkent).Date()
	now := time.Date(y, m, d, 4, 0, 0, 0, tashkent)

	// A page with one current fact.
	_, old := recordWithThoughts(t, db, user, "Тариф 100 сум")
	_, _ = db.Exec(ctx, `update items set topics_at = now() where user_id = $1`, user)
	learned := now.AddDate(0, -2, 0)
	if _, err := store.WriteTopic(ctx, db, user, store.TopicWrite{Title: "Цены", Summary: "Тарифы", Body: "Тариф 100 сум [1].",
		Sources: map[string]int{old[0]: 1}, Facts: []store.FactWrite{{Statement: "Тариф 100 сум", ThoughtID: old[0], Observed: learned}}}, now); err != nil {
		t.Fatal(err)
	}

	// A newer thought changes it: the page shows the new state, the old fact moves to «История».
	recordWithThoughts(t, db, user, "Тариф теперь 150 сум")
	f := ai.NewFake().
		RespondWith("route_topics", map[string]any{"updates": []map[string]any{
			{"page": nil, "newTitle": "Цены", "newSummary": nil, "parent": nil, "thoughts": []int{1}}}}).
		RespondWith("write_topic", map[string]any{"summary": "Тарифы", "body": "Тариф 150 сум [2].\n\n## История\n\n- выдумано", "split": nil,
			"facts": []map[string]any{
				{"statement": "Тариф 150 сум", "source": 2, "replaces": []int{1, 5}},
				{"statement": "Чужой источник", "source": 9, "replaces": []int{}},
			}})
	job := &Topics{DB: db, AI: f, Log: logx.New(io.Discard, "error", "t")}
	if n, err := job.Run(ctx, now); err != nil || n != 1 {
		t.Fatalf("written %d, %v", n, err)
	}
	var prompt string
	for _, c := range f.Calls {
		if c.Purpose == "write_topic" {
			prompt = c.Input
		}
	}
	if !strings.Contains(prompt, "1. ("+learned.Format("2006-01-02")+") Тариф 100 сум") {
		t.Errorf("current facts not in prompt: %s", prompt)
	}
	var body string
	_ = db.QueryRow(ctx, `select body from topics where user_id = $1 and title = 'Цены'`, user).Scan(&body)
	want := "Тариф 150 сум [2].\n\n## История\n\n- " + learned.Format("02.01.2006") + "–" + now.Format("02.01.2006") + ": Тариф 100 сум [1]"
	if body != want {
		t.Errorf("body %q", body)
	}
	var current, ended int
	_ = db.QueryRow(ctx, `select count(*) filter (where superseded_at is null), count(*) filter (where superseded_by is not null)
		from topic_facts where user_id = $1`, user).Scan(&current, &ended)
	if current != 1 || ended != 1 {
		t.Errorf("current %d ended %d", current, ended)
	}

	// Undo brings the old fact back and drops the new one.
	var action string
	_ = db.QueryRow(ctx, `select id from ai_actions where user_id = $1 and kind = 'update_topic'`, user).Scan(&action)
	if _, err := store.UndoAction(ctx, db, user, action); err != nil {
		t.Fatal(err)
	}
	var statement string
	_ = db.QueryRow(ctx, `select count(*), min(statement) from topic_facts where user_id = $1 and superseded_at is null`, user).Scan(&current, &statement)
	_ = db.QueryRow(ctx, `select count(*) from topic_facts where user_id = $1`, user).Scan(&ended)
	if current != 1 || ended != 1 || statement != "Тариф 100 сум" {
		t.Errorf("after undo: current %d total %d %q", current, ended, statement)
	}
}
