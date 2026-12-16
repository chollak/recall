package bot

import (
	"strings"
	"unicode"
)

// questionWords start a question to the assistant rather than a note to keep.
var questionWords = map[string]bool{
	"кто": true, "что": true, "где": true, "когда": true, "как": true, "какой": true, "какая": true,
	"какое": true, "какие": true, "каких": true, "сколько": true, "почему": true, "зачем": true,
	"чей": true, "чья": true, "покажи": true, "найди": true, "подскажи": true,
}

const questionMaxRunes = 300

// IsQuestion: a short typed message (not forwarded, no links) that asks something, so the
// bot answers it from the base instead of saving it. "Напомни…" stays a note: processing
// turns it into a reminder.
func IsQuestion(m *Message) bool {
	text := strings.TrimSpace(m.Text)
	if text == "" || m.ForwardOrigin != nil || len(LinkURLs(m)) > 0 || len([]rune(text)) > questionMaxRunes {
		return false
	}
	if strings.HasSuffix(text, "?") {
		return true
	}
	first := strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		return !unicode.IsLetter(r) && r != '-'
	})
	return len(first) > 1 && questionWords[first[0]]
}
