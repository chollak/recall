package calendar

import (
	"strings"
	"testing"
	"time"
)

const feed = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:once
SUMMARY:Созвон с Азизом\, по кредиту
DTSTART:20261217T050000Z
DTEND:20261217T053000Z
ATTENDEE;CN="Азиз Каримов";ROLE=REQ-PARTICIPANT:mailto:aziz@example.com
ATTENDEE:mailto:bobur@example.com
LOCATION:Zoom
END:VEVENT
BEGIN:VEVENT
UID:standup
SUMMARY:Стендап
DTSTART;TZID=Asia/Tashkent:20261201T093000
DTEND;TZID=Asia/Tashkent:20261201T094500
RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR
EXDATE;TZID=Asia/Tashkent:20261218T093000
END:VEVENT
BEGIN:VEVENT
UID:standup
RECURRENCE-ID;TZID=Asia/Tashkent:20261216T093000
SUMMARY:Стендап (перенесён)
DTSTART;TZID=Asia/Tashkent:20261216T120000
DTEND;TZID=Asia/Tashkent:20261216T121500
END:VEVENT
BEGIN:VEVENT
UID:bday
SUMMARY:ДР мамы
DTSTART;VALUE=DATE:20100317
RRULE:FREQ=YEARLY
END:VEVENT
BEGIN:VEVENT
UID:fortnight
SUMMARY:Ретро
DTSTART;TZID=Asia/Tashkent:20261203T160000
RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=3
END:VEVENT
BEGIN:VEVENT
UID:gone
SUMMARY:Отменено
STATUS:CANCELLED
DTSTART:20261217T080000Z
END:VEVENT
BEGIN:VEVENT
UID:long
SUMMARY:Очень длинное
  название встречи
DTSTART;VALUE=DATE:20261217
DTEND;VALUE=DATE:20261218
END:VEVENT
END:VCALENDAR`

func titles(o []Occurrence) string {
	s := make([]string, len(o))
	for i, x := range o {
		s[i] = x.Summary
		if !x.AllDay {
			s[i] = x.Start.Format("15:04 ") + s[i]
		}
	}
	return strings.Join(s, "; ")
}

func TestOnDay(t *testing.T) {
	tash, _ := time.LoadLocation("Asia/Tashkent")
	events := Parse(feed, tash)
	day := func(d int) time.Time { return time.Date(2026, 12, d, 8, 0, 0, 0, tash) }

	got := OnDay(events, day(17), tash)
	if s := titles(got); s != "Очень длинное название встречи; 09:30 Стендап; 10:00 Созвон с Азизом, по кредиту; 16:00 Ретро" {
		t.Errorf("17th: %s", s)
	}
	if call := got[2]; call.Location != "Zoom" || strings.Join(call.Attendees, ",") != "Азиз Каримов,bobur@example.com" || call.End.Sub(call.Start) != 30*time.Minute {
		t.Errorf("call: %+v", call)
	}
	// Moved occurrence replaces the 16th's; EXDATE drops the 18th; weekends have none.
	if s := titles(OnDay(events, day(16), tash)); s != "12:00 Стендап (перенесён)" {
		t.Errorf("16th: %s", s)
	}
	if s := titles(OnDay(events, day(18), tash)); s != "" {
		t.Errorf("18th: %s", s)
	}
	if s := titles(OnDay(events, day(19), tash)); s != "" {
		t.Errorf("Saturday: %s", s)
	}
	// Every other week, three times: 3rd, 17th, 31st; not the 10th.
	if s := titles(OnDay(events, day(10), tash)); strings.Contains(s, "Ретро") {
		t.Errorf("10th: %s", s)
	}
	if s := titles(OnDay(events, day(31), tash)); !strings.Contains(s, "Ретро") {
		t.Errorf("31st: %s", s)
	}
	if s := titles(OnDay(events, time.Date(2027, 1, 14, 8, 0, 0, 0, tash), tash)); strings.Contains(s, "Ретро") {
		t.Errorf("past COUNT: %s", s)
	}
	if s := titles(OnDay(events, time.Date(2027, 3, 17, 8, 0, 0, 0, tash), tash)); !strings.HasPrefix(s, "ДР мамы;") {
		t.Errorf("birthday: %s", s)
	}
}

func TestRuleParts(t *testing.T) {
	if parseRule("FREQ=HOURLY", time.UTC) != nil {
		t.Error("unsupported freq accepted")
	}
	r := parseRule("FREQ=DAILY;INTERVAL=3;UNTIL=20261220", time.UTC)
	if r.Interval != 3 || r.Until.Format("2006-01-02 15:04") != "2026-12-20 23:59" {
		t.Errorf("%+v", r)
	}
	e := Event{Start: time.Date(2026, 12, 14, 9, 0, 0, 0, time.UTC), End: time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC), Rule: r}
	for d, want := range map[int]bool{14: true, 15: false, 17: true, 20: true, 23: false} {
		if _, ok := e.occurrenceOn(time.Date(2026, 12, d, 0, 0, 0, 0, time.UTC), time.UTC); ok != want {
			t.Errorf("day %d: %v", d, ok)
		}
	}
}
