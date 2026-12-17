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

func TestRunSearchEval(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	user := itemsUser(t, db, 885005)
	if _, err := db.Exec(ctx, `delete from eval_runs`); err != nil {
		t.Fatal(err)
	}
	// Other tests' users must not be checked here.
	_, _ = db.Exec(ctx, `update items set summary = null where user_id <> $1`, user)
	f := ai.NewFake().RespondWith("eval_question", map[string]any{"question": "онбординг первой недели"})
	for _, text := range []string{"онбординг первой недели важнее фич", "рецепт плова"} {
		var item string
		_ = db.QueryRow(ctx, `insert into items (user_id, type, status, title, summary) values ($1, 'note', 'ready', $2, $2) returning id`, user, text).Scan(&item)
		vec, _ := f.Embed(ctx, ai.Call{}, []string{text})
		if err := store.ReplaceChunks(ctx, db, user, item, []store.Chunk{{Text: text, Embedding: vec[0]}}); err != nil {
			t.Fatal(err)
		}
	}
	now := time.Date(2026, 12, 20, 3, 0, 0, 0, time.UTC)
	log := logx.New(io.Discard, "error", "t")
	if n, err := RunSearchEval(ctx, db, f, log, now); err != nil || n != 1 {
		t.Fatalf("checked %d, %v", n, err)
	}
	var questions int
	var hit1, hit5 float64
	if err := db.QueryRow(ctx, `select questions, hit_at_1, hit_at_5 from eval_runs where user_id = $1`, user).Scan(&questions, &hit1, &hit5); err != nil {
		t.Fatal(err)
	}
	// Both records got the same question: the onboarding one is found first, the pilaf one is not.
	if questions != 2 || hit1 != 0.5 || hit5 < 0.5 {
		t.Errorf("questions %d hit1 %v hit5 %v", questions, hit1, hit5)
	}
	if n, _ := RunSearchEval(ctx, db, f, log, now.Add(24*time.Hour)); n != 0 {
		t.Error("checked twice in a week")
	}
}
