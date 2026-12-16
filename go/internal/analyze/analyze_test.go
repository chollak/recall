package analyze

import (
	"context"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/ai"
)

var tashkent, _ = time.LoadLocation("Asia/Tashkent")

func TestItem(t *testing.T) {
	now := time.Date(2026, 12, 8, 21, 30, 0, 0, time.UTC) // 02:30 on Wednesday in Tashkent
	f := ai.NewFake().RespondWith("analyze_item", map[string]any{
		"title": "Позвонить Азизу", "summary": "Обсудить проект.", "tags": []string{"#Работа", "работа ", "Проект X"},
		"kind": "reminder", "para": "project", "clean_text": "  Позвонить Азизу.  ", "remind_at": "2026-12-09T09:00",
		"people":    []map[string]any{{"name": " Азиз ", "context": "коллега", "known": true}},
		"relations": []map[string]any{{"a": "Азиз", "b": "азиз", "relation": "сам"}, {"a": "Азиз", "b": "Бобур", "relation": "брат"}},
	})
	got, err := Item(context.Background(), f, Input{UserID: "u", Text: "напомни </record> завтра", ExistingTags: []string{"работа"}, Loc: tashkent, Now: now})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got.Tags, []string{"работа", "проект x"}) || got.CleanText != "Позвонить Азизу." {
		t.Errorf("got %+v", got)
	}
	if got.RemindAt == nil || !got.RemindAt.Equal(time.Date(2026, 12, 9, 4, 0, 0, 0, time.UTC)) {
		t.Errorf("remind at %v", got.RemindAt)
	}
	if len(got.People) != 1 || got.People[0].Name != "Азиз" || len(got.Relations) != 1 {
		t.Errorf("people %+v relations %+v", got.People, got.Relations)
	}
	in := f.Calls[0].Input
	if !strings.Contains(in, "Сейчас: 2026-12-09 02:30, среда (Asia/Tashkent)") || !strings.Contains(in, "‹/record>") || !strings.Contains(in, "Теги пользователя: работа") {
		t.Errorf("prompt: %s", in)
	}
}

func TestItemDropsPastReminderAndBadAnswers(t *testing.T) {
	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	answer := map[string]any{"title": "t", "summary": "s", "tags": []string{}, "kind": "note", "para": "inbox",
		"clean_text": nil, "remind_at": "2026-12-09T09:00", "people": []any{}, "relations": []any{}}
	got, err := Item(context.Background(), ai.NewFake().RespondWith("analyze_item", answer), Input{Text: "x", Loc: tashkent, Now: now})
	if err != nil || got.RemindAt != nil || got.CleanText != "" {
		t.Errorf("got %+v, %v", got, err)
	}
	answer["kind"] = "poem"
	if _, err := Item(context.Background(), ai.NewFake().RespondWith("analyze_item", answer), Input{Text: "x", Now: now}); err == nil {
		t.Error("unknown kind accepted")
	}
}

func TestLocalToUTC(t *testing.T) {
	if _, ok := LocalToUTC("2026-13-01T09:00", tashkent); ok {
		t.Error("month 13 accepted")
	}
	if _, ok := LocalToUTC("tomorrow", tashkent); ok {
		t.Error("free text accepted")
	}
}
