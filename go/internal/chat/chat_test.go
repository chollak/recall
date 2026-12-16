package chat

import (
	"context"
	"strings"
	"testing"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/store"
)

func TestHelpers(t *testing.T) {
	var got []string
	for _, r := range RRF([]string{"a", "b", "c"}, []string{"b", "d"}) {
		got = append(got, r.ID)
	}
	if strings.Join(got, "") != "badc" {
		t.Errorf("rrf %v", got)
	}
	hits := RelevantVectorHits([]store.ChunkHit{{ItemID: "a", Similarity: 0.5}, {ItemID: "b", Similarity: 0.4}, {ItemID: "c", Similarity: 0.35}, {ItemID: "d", Similarity: 0.2}})
	if len(hits) != 2 {
		t.Errorf("relevant %v", hits)
	}
	md := "## Итог\n**Нурсултан** знает PHP [1].\n- первый *важный* пункт [2]\n* второй\nкод `x` и 2 * 3 = 6"
	if got := StripMarkdown(md); got != "Итог\nНурсултан знает PHP [1].\n— первый важный пункт [2]\n— второй\nкод x и 2 * 3 = 6" {
		t.Errorf("markdown %q", got)
	}
	if QuoteOf("  короткий   текст ") != "короткий текст" {
		t.Error("short quote")
	}
	q := QuoteOf(strings.Repeat("слово ", 100))
	if !strings.HasSuffix(q, "слово…") || len([]rune(q)) > 281 {
		t.Errorf("long quote %q", q)
	}
	f := Format(Answer{Text: "Ответ [1].", Topics: []string{"Скоринг"}, Citations: []Citation{{N: 1, Title: "Статья", URL: "https://x.dev"}}})
	if f != "Ответ [1].\n\nИз тем: «Скоринг»\n\nИсточники:\n[1] Статья — https://x.dev" {
		t.Errorf("format %q", f)
	}
}

func TestAsk(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	var user string
	if err := db.QueryRow(ctx, `insert into users (telegram_id) values (888001) on conflict (telegram_id) do update set telegram_id = excluded.telegram_id returning id`).Scan(&user); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{`delete from items where user_id = $1`, `delete from people where user_id = $1`, `delete from topics where user_id = $1`} {
		if _, err := db.Exec(ctx, q, user); err != nil {
			t.Fatal(err)
		}
	}
	f := ai.NewFake()
	if a, err := Ask(ctx, db, f, user, "что я знаю про онбординг?"); err != nil || a.Text != NothingFound {
		t.Fatalf("empty base: %+v %v", a, err)
	}

	vec, _ := f.Embed(ctx, ai.Call{}, []string{"онбординг"})
	var item string
	if err := db.QueryRow(ctx, `insert into items (user_id, type, status, title, summary, source_url) values ($1, 'link', 'ready', 'Онбординг', 'Про первую неделю', 'https://x.dev/o') returning id`, user).Scan(&item); err != nil {
		t.Fatal(err)
	}
	if err := store.ReplaceChunks(ctx, db, user, item, []store.Chunk{{Text: "онбординг важнее фич", Embedding: vec[0]}}); err != nil {
		t.Fatal(err)
	}
	var aziz, bobur string
	_ = db.QueryRow(ctx, `insert into people (user_id, name, notes, known_directly) values ($1, 'Азиз', 'коллега', true) returning id`, user).Scan(&aziz)
	_ = db.QueryRow(ctx, `insert into people (user_id, name, known_directly) values ($1, 'Бобур', false) returning id`, user).Scan(&bobur)
	_, _ = db.Exec(ctx, `insert into person_edges (from_person_id, to_person_id, relation) values ($1, $2, 'брат')`, aziz, bobur)

	f.RespondWith("chat_answer", map[string]any{"answer": "**Онбординг** важнее фич [1].", "used_sources": []int{}, "used_topics": []string{}})
	a, err := Ask(ctx, db, f, user, "онбординг")
	if err != nil {
		t.Fatal(err)
	}
	if a.Text != "Онбординг важнее фич [1]." || len(a.Citations) != 1 || a.Citations[0].URL != "https://x.dev/o" {
		t.Errorf("answer %+v", a)
	}
	in := f.Calls[len(f.Calls)-1].Input
	if !strings.Contains(in, `<source n="1">`) || !strings.Contains(in, "Бобур [через знакомых: Азиз → Бобур (брат)]") || !strings.Contains(in, "Вопрос: онбординг") {
		t.Errorf("prompt %s", in)
	}
}
