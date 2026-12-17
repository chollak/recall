package brief

import (
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/chollak/recall/go/internal/calendar"
)

// PersonNote is someone from the people graph, for meeting notes.
type PersonNote struct {
	Name, Notes string
}

// Meeting is one line of «📅 Сегодня» with what Recall knows about who is in it.
type Meeting struct {
	Time, Title string
	People      []string // «Имя — заметка»
}

const (
	maxMeetings      = 8
	peoplePerMeeting = 3
	noteChars        = 120
)

// Meetings turns the day's occurrences into brief lines and finds the people in each:
// an attendee with the same name, or a person whose full name, or first name of at least
// three letters, is a word in the title.
func Meetings(day []calendar.Occurrence, people []PersonNote) []Meeting {
	var out []Meeting
	for _, o := range day {
		if len(out) == maxMeetings {
			break
		}
		m := Meeting{Title: strings.TrimSpace(o.Summary)}
		if m.Title == "" {
			m.Title = "Без названия"
		}
		if !o.AllDay {
			m.Time = o.Start.Format("15:04")
		}
		words := wordSet(o.Summary)
		for _, p := range people {
			if len(m.People) == peoplePerMeeting {
				break
			}
			if p.Notes == "" || !inMeeting(p.Name, o.Attendees, words, o.Summary) {
				continue
			}
			m.People = append(m.People, p.Name+" — "+cutNote(p.Notes))
		}
		out = append(out, m)
	}
	return out
}

func inMeeting(name string, attendees []string, words map[string]bool, title string) bool {
	name = strings.TrimSpace(name)
	if name == "" {
		return false
	}
	for _, a := range attendees {
		if strings.EqualFold(strings.TrimSpace(a), name) {
			return true
		}
	}
	if strings.Contains(strings.ToLower(title), strings.ToLower(name)) && strings.Contains(name, " ") {
		return true
	}
	first := strings.ToLower(strings.Fields(name)[0])
	if utf8.RuneCountInString(first) < 3 {
		return false
	}
	// «Азизом» still names Азиз: allow a short Russian case ending.
	for w := range words {
		if w == first || (strings.HasPrefix(w, first) && utf8.RuneCountInString(w)-utf8.RuneCountInString(first) <= 2) {
			return true
		}
	}
	return false
}

func wordSet(s string) map[string]bool {
	set := map[string]bool{}
	for _, w := range strings.FieldsFunc(strings.ToLower(s), func(r rune) bool { return !unicode.IsLetter(r) }) {
		set[w] = true
	}
	return set
}

func cutNote(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if utf8.RuneCountInString(s) <= noteChars {
		return s
	}
	return string([]rune(s)[:noteChars]) + "…"
}
