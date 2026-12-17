package brief

import (
	"strings"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/calendar"
)

func TestMeetings(t *testing.T) {
	at := time.Date(2026, 12, 17, 10, 0, 0, 0, time.UTC)
	day := []calendar.Occurrence{
		{Summary: "ДР мамы", AllDay: true, Start: at},
		{Summary: "Созвон с Азизом по кредиту", Start: at, Attendees: []string{"Бобур Алиев"}},
		{Summary: "Обед", Start: at.Add(2 * time.Hour)},
	}
	people := []PersonNote{
		{Name: "Азиз Каримов", Notes: "PM в банке, любит горы"},
		{Name: "Бобур Алиев", Notes: strings.Repeat("я", 200)},
		{Name: "Ди", Notes: "коротко"}, // too short a first name to match by itself
		{Name: "Обедов", Notes: ""},    // no notes: nothing to say
	}
	got := Meetings(day, people)
	if len(got) != 3 || got[0].Time != "" || got[1].Time != "10:00" || got[2].Title != "Обед" || len(got[2].People) != 0 {
		t.Fatalf("%+v", got)
	}
	if p := got[1].People; len(p) != 2 || p[0] != "Азиз Каримов — PM в банке, любит горы" || !strings.HasSuffix(p[1], "…") {
		t.Errorf("people %q", p)
	}
	text := Compose(Input{Meetings: got, Loc: time.UTC})
	if !strings.Contains(text, "📅 Сегодня:\n— ДР мамы\n— 10:00 Созвон с Азизом по кредиту\n   Азиз Каримов — PM в банке") {
		t.Errorf("compose:\n%s", text)
	}
}
