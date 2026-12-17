package topics

import (
	"context"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/ai"
)

func src(title string) Source { return Source{Title: title, Body: title + "."} }

func TestRoute(t *testing.T) {
	null := any(nil)
	f := ai.NewFake().RespondWith("route_topics", map[string]any{"updates": []map[string]any{
		{"page": 2, "newTitle": null, "newSummary": null, "parent": null, "thoughts": []int{1, 1, 9}},
		{"page": 2, "newTitle": null, "newSummary": null, "parent": null, "thoughts": []int{2}},
		{"page": null, "newTitle": "  Скоринг [ИП] ", "newSummary": "Как", "parent": 1, "thoughts": []int{2}},
		{"page": null, "newTitle": "", "newSummary": null, "parent": null, "thoughts": []int{1}},
		{"page": 7, "newTitle": "Маркетинг", "newSummary": null, "parent": 9, "kind": "project", "thoughts": []int{1}},
		{"page": null, "newTitle": "Лишняя", "newSummary": null, "parent": null, "thoughts": []int{1}},
	}})
	plans, err := Route(context.Background(), f, "u", []Source{src("a"), src("b")},
		[]Candidate{{ID: "t1", Title: "Service-credit"}, {ID: "t2", Title: "Глоссарий", Summary: "Термины"}})
	if err != nil {
		t.Fatal(err)
	}
	want := []Plan{
		{TopicID: "t2", Thoughts: []int{1}},
		{Title: "Скоринг ИП", Summary: "Как", ParentID: "t1", Kind: KindTopic, Thoughts: []int{2}},
		{Title: "Маркетинг", Kind: KindProject, Thoughts: []int{1}},
	}
	if !reflect.DeepEqual(plans, want) {
		t.Errorf("got %+v", plans)
	}
	if !strings.Contains(f.Calls[0].Input, "2. Глоссарий — Термины") {
		t.Errorf("prompt %s", f.Calls[0].Input)
	}
}

func TestRewritePage(t *testing.T) {
	f := ai.NewFake().RespondWith("write_topic", map[string]any{
		"summary": " О скоринге ", "body": "# Скоринг\n\nТекст [1].",
		"split": map[string]any{"title": "Лимиты/ИП", "summary": "s", "body": "# Лимиты\nЛимиты [1]."},
	})
	got, err := RewritePage(context.Background(), f, RewriteInput{
		UserID: "u", Title: "Скоринг", Sources: []Source{{Title: "a", Body: "a.", UserTake: "Согласен"}},
		Refs: []int{1}, OtherTitles: []string{"Глоссарий"},
	})
	if err != nil {
		t.Fatal(err)
	}
	want := Rewrite{Summary: "О скоринге", Body: "Текст [1].", Split: &Split{Title: "Лимиты ИП", Summary: "s", Body: "Лимиты [1]."}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v %+v", got, got.Split)
	}
	in := f.Calls[0].Input
	if !strings.Contains(in, "Мнение человека: Согласен") || !strings.Contains(in, "(пока пусто)") || !strings.Contains(in, "Другие страницы: Глоссарий") {
		t.Errorf("prompt %s", in)
	}
}

func TestHelpers(t *testing.T) {
	body := "См. [[Глоссарий]] и [[Скоринг|скоринг]]. Факт [2]. Ещё [1, 3]. [[Глоссарий]] [[12]]"
	if got := WikiLinks(body); !reflect.DeepEqual(got, []string{"Глоссарий", "Скоринг", "12"}) {
		t.Errorf("links %v", got)
	}
	if got := CitedRefs(body); !reflect.DeepEqual(got, []int{1, 2, 3}) {
		t.Errorf("refs %v", got)
	}
	if got := RenumberCitations("А [4]. Б [7, 9]. В [9]. [[Тема]]", map[int]int{4: 1, 7: 2}); got != "А [1]. Б [2]. В . [[Тема]]" {
		t.Errorf("renumber %q", got)
	}
	old := strings.Repeat("я", 1000)
	if !LostTooMuch(old, Rewrite{Body: strings.Repeat("я", 500)}) || LostTooMuch(old, Rewrite{Body: strings.Repeat("я", 900)}) ||
		LostTooMuch(old, Rewrite{Body: "x", Split: &Split{}}) {
		t.Error("lostTooMuch")
	}
	if CleanTitle("a: b?") != "a b" {
		t.Error("cleanTitle")
	}
}

func TestRewriteFacts(t *testing.T) {
	f := ai.NewFake().RespondWith("write_topic", map[string]any{"summary": "s", "body": "# Т\n\nТекст [3].\n\n## История\n\n- старое", "split": nil,
		"facts": []map[string]any{
			{"statement": "  Лимит   500 млн ", "source": 3, "replaces": []int{1, 0, 4}},
			{"statement": "Не отсюда", "source": 1, "replaces": []int{}},
			{"statement": " ", "source": 3, "replaces": []int{}},
		}})
	r, err := RewritePage(context.Background(), f, RewriteInput{UserID: "u", Title: "Т", Body: "Было.\n\n## История\n\n- x",
		Sources: []Source{src("a")}, Refs: []int{3}, Facts: []Fact{{Statement: "Лимит 300 млн"}}})
	if err != nil {
		t.Fatal(err)
	}
	if r.Body != "Текст [3]." || !reflect.DeepEqual(r.Facts, []NewFact{{Statement: "Лимит 500 млн", Ref: 3, Replaces: []int{1}}}) {
		t.Errorf("got %q %+v", r.Body, r.Facts)
	}
	if in := f.Calls[0].Input; strings.Contains(in, "## История") || !strings.Contains(in, "1. (0001-01-01) Лимит 300 млн") {
		t.Errorf("prompt %s", in)
	}
}

func TestWithHistory(t *testing.T) {
	d := func(day int) time.Time { return time.Date(2026, 3, day, 0, 0, 0, 0, time.UTC) }
	got := WithHistory("Текст.\n\n## История\n\n- старое", []Past{
		{Statement: "А", Observed: d(1), Ending: d(5), Ref: 2},
		{Statement: "Б", Observed: d(2), Ending: d(9)},
	})
	want := "Текст.\n\n## История\n\n- 02.03.2026–09.03.2026: Б\n- 01.03.2026–05.03.2026: А [2]"
	if got != want {
		t.Errorf("got %q", got)
	}
	if WithHistory("Текст.", nil) != "Текст." || StripHistory("## История\n- x") != "" {
		t.Error("empty history")
	}
}
