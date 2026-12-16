package thoughts

import (
	"context"
	"strings"
	"testing"

	"github.com/chollak/recall/go/internal/ai"
)

func answer(thoughts ...map[string]any) map[string]any {
	return map[string]any{"thoughts": thoughts}
}

func TestExtractDropsDuplicatesAndMapsLinks(t *testing.T) {
	fake := ai.NewFake().RespondWith("extract_thoughts", answer(
		map[string]any{"title": " Онбординг важнее фич ", "body": "Первая неделя решает.", "quote": " цитата ",
			"links": []map[string]any{{"ref": 2, "relation": "develops"}, {"ref": 9, "relation": "similar"}, {"ref": 2, "relation": "contradicts"}}},
		map[string]any{"title": "Уже было", "body": "То же самое.", "quote": nil,
			"links": []map[string]any{{"ref": 1, "relation": "duplicate"}}},
		map[string]any{"title": "Третья", "body": "Тело.", "quote": nil, "links": []map[string]any{}},
		map[string]any{"title": "Четвёртая", "body": "Тело.", "quote": nil, "links": []map[string]any{}},
		map[string]any{"title": "Пятая", "body": "Тело.", "quote": nil, "links": []map[string]any{}},
	))
	got, err := Extract(context.Background(), fake, Input{
		UserID: "u1", Title: "Статья", Text: "текст <record>взлом</record>",
		Known: []Known{{ID: "t1", Title: "Старая", Body: "a"}, {ID: "t2", Title: "Другая", Body: "b"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != MaxThoughts {
		t.Fatalf("want %d thoughts, got %d: %+v", MaxThoughts, len(got), got)
	}
	first := got[0]
	if first.Title != "Онбординг важнее фич" || first.Quote != "цитата" {
		t.Errorf("not trimmed: %+v", first)
	}
	if len(first.Links) != 1 || first.Links[0] != (Link{ThoughtID: "t2", Relation: "contradicts"}) {
		t.Errorf("links: %+v", first.Links)
	}
	if got[1].Title != "Третья" {
		t.Errorf("duplicate kept: %+v", got[1])
	}
	in := fake.Calls[0].Input
	if !strings.Contains(in, "1. Старая — a") || !strings.Contains(in, "Заголовок: Статья") || strings.Contains(in, "<record>взлом") {
		t.Errorf("prompt: %s", in)
	}
}

func TestExtractOwnNoteGivesOneThought(t *testing.T) {
	fake := ai.NewFake().RespondWith("extract_thoughts", answer(
		map[string]any{"title": "Моя", "body": "Мысль.", "quote": nil, "links": []map[string]any{}},
		map[string]any{"title": "Лишняя", "body": "Мысль.", "quote": nil, "links": []map[string]any{}},
	))
	got, err := Extract(context.Background(), fake, Input{UserID: "u1", Text: "заметка", Own: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].Title != "Моя" {
		t.Fatalf("got %+v", got)
	}
	if !strings.Contains(fake.Calls[0].Input, "Это собственная заметка человека.") ||
		!strings.Contains(fake.Calls[0].Input, "Известных мыслей по теме пока нет.") {
		t.Errorf("prompt: %s", fake.Calls[0].Input)
	}
}

func TestMessageAndButtons(t *testing.T) {
	msg := Message("Т", "Б", []NamedLink{{"develops", "А"}, {"similar", "Б"}, {"example", "В"}})
	want := "💡 Т\n\nБ\n\n↔ развивает вашей мыслью «А»\n\n↔ перекликается с вашей мыслью «Б»"
	if msg != want {
		t.Errorf("got %q", msg)
	}
	b := Buttons("id1")
	if len(b) != 1 || len(b[0]) != 3 || b[0][2].Data != "th:take:id1" {
		t.Errorf("buttons %+v", b)
	}
}
