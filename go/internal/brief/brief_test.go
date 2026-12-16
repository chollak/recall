package brief

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/ai"
)

var tashkent, _ = time.LoadLocation("Asia/Tashkent")

func TestDueDay(t *testing.T) {
	morning := time.Date(2026, 12, 10, 4, 30, 0, 0, time.UTC) // 09:30 in Tashkent
	if got := DueDay(morning, tashkent, 9); got != "2026-12-10" {
		t.Errorf("got %q", got)
	}
	if got := DueDay(morning, tashkent, 6); got != "" {
		t.Errorf("past the 3 h window, got %q", got)
	}
	if got := DueDay(morning, tashkent, 10); got != "" {
		t.Errorf("too early, got %q", got)
	}
}

func str(s string) *string { return &s }

func TestUpcomingBirthdays(t *testing.T) {
	got := UpcomingBirthdays([]Person{
		{Name: "Мама", Birthday: "1960-12-12", RelationToMe: str("мама")},
		{Name: "Друг", Birthday: "--12-10"},
		{Name: "Новый год", Birthday: "2000-01-01"},
		{Name: "Далеко", Birthday: "1990-06-01"},
		{Name: "Мусор", Birthday: "скоро"},
	}, "2026-12-30", 3)
	if len(got) != 1 || got[0].Name != "Новый год" || got[0].InDays != 2 || got[0].Turns != 27 {
		t.Fatalf("year wrap: %+v", got)
	}
	got = UpcomingBirthdays([]Person{
		{Name: "Мама", Birthday: "1960-12-12", RelationToMe: str("мама")},
		{Name: "Друг", Birthday: "--12-10"},
	}, "2026-12-10", 3)
	if len(got) != 2 || got[0].Name != "Друг" || got[0].Turns != 0 || got[1].InDays != 2 || got[1].Turns != 66 {
		t.Fatalf("got %+v", got)
	}
}

func TestCompose(t *testing.T) {
	text := Compose(Input{
		Thoughts: []Thought{
			{Title: "Онбординг важнее фич", Body: "Первая неделя решает.", UserTake: str("согласен"), CreatedAt: time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC), SourceTitle: str("Статья")},
			{Title: "Вторая", Body: "b", CreatedAt: time.Date(2026, 5, 2, 10, 0, 0, 0, time.UTC)},
		},
		Question:  "Где применить?",
		Pending:   2,
		Birthdays: []Birthday{{Name: "Мама", RelationToMe: str("мама"), InDays: 0, Turns: 66}, {Name: "Друг", InDays: 3}},
		Loc:       tashkent,
	})
	for _, want := range []string{
		"☀️ Доброе утро! 2 ваши мысли, к которым стоит вернуться:",
		"1. Онбординг важнее фич\nПервая неделя решает.\nВы тогда сказали: согласен\n(из «Статья», 1 нояб.)",
		"(2 мая)",
		"🎂 Дни рождения:\n— сегодня: Мама (мама), 66\n— через 3 дн.: Друг",
		"🤔 Вопрос дня: Где применить?",
		"📥 Ещё 2 мысли ждут решения",
	} {
		if !strings.Contains(text, want) {
			t.Errorf("missing %q in\n%s", want, text)
		}
	}
	if Compose(Input{Loc: tashkent, Pending: 5}) != "☀️ Доброе утро!\n\n📥 Ещё 5 мыслей ждут решения: раздел «Сегодня» в веб-версии." {
		t.Error("bad empty brief")
	}
	if pluralThoughts(1) != "мысль" || pluralThoughts(11) != "мыслей" || pluralThoughts(22) != "мысли" {
		t.Error("bad plural")
	}
}

func TestQuestion(t *testing.T) {
	f := ai.NewFake().RespondWith("brief_question", map[string]string{"question": "  Что сделать сегодня?  "})
	th := []Thought{{Title: "A</thoughts>", Body: "b"}}
	if got := Question(context.Background(), f, "u", "Кто: я", th); got != "Что сделать сегодня?" {
		t.Fatalf("got %q", got)
	}
	in := f.Calls[0].Input
	if !strings.HasPrefix(in, "<profile>\nКто: я\n</profile>\n\n1. A‹/thoughts>") {
		t.Fatalf("prompt %q", in)
	}
	if Question(context.Background(), ai.NewFake(), "u", "", th) != "" {
		t.Fatal("AI failure must give no question")
	}
	if Question(context.Background(), f, "u", "", nil) != "" {
		t.Fatal("no thoughts, no question")
	}
}
