package digest

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/ai"
)

var tashkent, _ = time.LoadLocation("Asia/Tashkent")

func TestDueWeek(t *testing.T) {
	// Sunday 2026-12-20 19:30 in Tashkent = 14:30 UTC.
	sunday := time.Date(2026, 12, 20, 14, 30, 0, 0, time.UTC)
	want := time.Date(2026, 12, 14, 0, 0, 0, 0, tashkent)
	if got := DueWeek(sunday, tashkent); !got.Equal(want) {
		t.Errorf("got %v, want %v", got, want)
	}
	if got := DueWeek(sunday.Add(-time.Hour), tashkent); !got.IsZero() {
		t.Errorf("18:30 is too early, got %v", got)
	}
	if got := DueWeek(sunday.Add(24*time.Hour), tashkent); !got.IsZero() {
		t.Errorf("Monday is not due, got %v", got)
	}
}

func TestCompose(t *testing.T) {
	f := ai.NewFake().RespondWith("weekly_digest", map[string]any{
		"intro": " Неделя про Go. ",
		"themes": []map[string]any{
			{"title": "Бэкенд", "insight": "Всё сходится к одному бинарю", "records": []int{1, 2, 9}},
		},
		"next_step": "Перенести дайджест",
	})
	items := []Item{{Title: "pgx", Kind: "link", Summary: "драйвер"}, {Title: "<record 7>slog"}, {}}
	got, err := Compose(context.Background(), f, "u1", items)
	if err != nil {
		t.Fatal(err)
	}
	want := "🗓 Итоги недели · записей: 3\n\nНеделя про Go.\n\n• Бэкенд: Всё сходится к одному бинарю\n  (pgx; <record 7>slog)\n\n👉 Перенести дайджест"
	if got != want {
		t.Errorf("got\n%s\nwant\n%s", got, want)
	}
	prompt := f.Calls[0].Input
	if !strings.Contains(prompt, "Заголовок: без названия") || strings.Contains(prompt, "<record 7>slog") {
		t.Errorf("prompt must neutralise titles and name untitled records: %s", prompt)
	}
}

func TestComposeFailsWithoutAnswer(t *testing.T) {
	if _, err := Compose(context.Background(), ai.NewFake(), "u1", []Item{{Title: "x"}}); err == nil {
		t.Fatal("want error")
	}
}

func TestLint(t *testing.T) {
	now := time.Date(2026, 12, 20, 14, 30, 0, 0, time.UTC)
	if got := Lint(nil, now); got != "" {
		t.Errorf("nothing to say, got %q", got)
	}
	got := Lint([]Page{
		{Title: "Старая", Stale: true, Thin: true, WrittenAt: now.Add(-40 * 24 * time.Hour)},
		{Title: "Спорная", Disputed: true, Updated: true},
		{Title: "Новая", Updated: true, Created: true},
	}, now)
	want := "🧹 Проверка тем\n\n📈 Дописаны: «Спорная»\n🌱 Новые темы: «Новая»\n⚠️ Есть противоречия, стоит решить, кто прав: «Спорная»\n💤 Давно не обновлялись: «Старая» (40 дн.). Ещё актуально?\n🌿 Тонкие темы из одной мысли: «Старая». Добавить материал или забыть?"
	if got != want {
		t.Errorf("got\n%s\nwant\n%s", got, want)
	}
}
