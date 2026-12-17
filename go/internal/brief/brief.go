// Package brief builds the morning brief: when it is due, which birthdays to mention, the
// question of the day and the message text. It mirrors packages/core/src/brief.ts.
package brief

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/prompt"
)

// SendWindowHours: the brief goes out from the brief hour until this many hours later.
const SendWindowHours = 3

// LocalClock is the local day "YYYY-MM-DD" and hour in loc.
func LocalClock(now time.Time, loc *time.Location) (string, int) {
	t := now.In(loc)
	return t.Format("2006-01-02"), t.Hour()
}

// DueDay is the local day whose brief is due now, or "" outside the morning window.
func DueDay(now time.Time, loc *time.Location, briefHour int) string {
	day, hour := LocalClock(now, loc)
	if hour >= briefHour && hour < briefHour+SendWindowHours {
		return day
	}
	return ""
}

// Thought is one thought shown in the brief.
type Thought struct {
	ID          string
	Title       string
	Body        string
	UserTake    *string
	CreatedAt   time.Time
	SourceTitle *string
}

// Person is someone with a birthday ("YYYY-MM-DD" or "--MM-DD").
type Person struct {
	Name         string
	Birthday     string
	RelationToMe *string
}

// Birthday is an upcoming birthday; InDays 0 is today, Turns 0 when the year is unknown.
type Birthday struct {
	Name         string
	RelationToMe *string
	InDays       int
	Turns        int
}

var birthdayRe = regexp.MustCompile(`^(\d{4}|-)-?(\d{2})-(\d{2})$`)

// UpcomingBirthdays from today ("YYYY-MM-DD") within days, soonest first.
func UpcomingBirthdays(people []Person, today string, days int) []Birthday {
	start, err := time.Parse("2006-01-02", today)
	if err != nil {
		return nil
	}
	var out []Birthday
	for _, p := range people {
		m := birthdayRe.FindStringSubmatch(p.Birthday)
		if m == nil {
			continue
		}
		month, _ := strconv.Atoi(m[2])
		day, _ := strconv.Atoi(m[3])
		for _, year := range []int{start.Year(), start.Year() + 1} {
			date := time.Date(year, time.Month(month), day, 0, 0, 0, 0, time.UTC)
			inDays := int(date.Sub(start).Hours() / 24)
			if inDays >= 0 && inDays <= days {
				turns := 0
				if born, err := strconv.Atoi(m[1]); err == nil {
					turns = year - born
				}
				out = append(out, Birthday{Name: p.Name, RelationToMe: p.RelationToMe, InDays: inDays, Turns: turns})
				break
			}
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].InDays != out[j].InDays {
			return out[i].InDays < out[j].InDays
		}
		return out[i].Name < out[j].Name
	})
	return out
}

const questionSystem = `Ты помогаешь человеку думать над его собственными мыслями.
По списку его мыслей задай один короткий вопрос (до 200 символов), который заставит применить их к своей жизни или работе сегодня.
Конкретно, без пафоса и без «как вы думаете». На «ты» не переходи, обращайся на «вы». Пиши по-русски.
` + prompt.ProfileRule + "\n" + prompt.DataRule

var questionSchema = json.RawMessage(`{"type":"object","properties":{"question":{"type":"string"}},"required":["question"],"additionalProperties":false}`)

// Question asks for one reflective question; "" when there are no thoughts or AI fails
// (the brief goes out anyway).
func Question(ctx context.Context, p ai.Provider, userID, profile string, thoughts []Thought) string {
	if len(thoughts) == 0 {
		return ""
	}
	lines := make([]string, len(thoughts))
	for i, t := range thoughts {
		lines[i] = fmt.Sprintf("%d. %s — %s", i+1, t.Title, t.Body)
	}
	var out struct {
		Question string `json:"question"`
	}
	err := p.GenerateObject(ctx, ai.ObjectRequest{
		Call:      ai.Call{Purpose: "brief_question", UserID: userID},
		Tier:      ai.Fast,
		System:    questionSystem,
		Prompt:    prompt.Join(prompt.ProfileBlock(profile), prompt.Neutralize(strings.Join(lines, "\n"))),
		Schema:    questionSchema,
		MaxTokens: 300,
	}, &out)
	q := strings.TrimSpace(out.Question)
	if err != nil || q == "" {
		return ""
	}
	if r := []rune(q); len(r) > 300 {
		q = string(r[:300])
	}
	return q
}

var monthsShort = []string{"янв.", "февр.", "мар.", "апр.", "мая", "июн.", "июл.", "авг.", "сент.", "окт.", "нояб.", "дек."}

// ShortDate is "16 дек." in loc, like Intl ru-RU {day: numeric, month: short}.
func ShortDate(t time.Time, loc *time.Location) string {
	t = t.In(loc)
	return fmt.Sprintf("%d %s", t.Day(), monthsShort[t.Month()-1])
}

// Input is everything the message is built from.
type Input struct {
	Thoughts  []Thought
	Question  string
	Pending   int
	Birthdays []Birthday
	Meetings  []Meeting
	Loc       *time.Location
}

// Compose is the plain-text (no parse mode) morning brief.
func Compose(in Input) string {
	var parts []string
	switch len(in.Thoughts) {
	case 0:
		parts = append(parts, "☀️ Доброе утро!")
	case 1:
		parts = append(parts, "☀️ Доброе утро! Одна ваша мысль, к которой стоит вернуться:")
	default:
		parts = append(parts, fmt.Sprintf("☀️ Доброе утро! %d ваши мысли, к которым стоит вернуться:", len(in.Thoughts)))
	}
	for i, t := range in.Thoughts {
		from := ""
		if t.SourceTitle != nil && *t.SourceTitle != "" {
			from = "из «" + *t.SourceTitle + "», "
		}
		lines := []string{fmt.Sprintf("%d. %s", i+1, t.Title), t.Body}
		if t.UserTake != nil && *t.UserTake != "" {
			lines = append(lines, "Вы тогда сказали: "+*t.UserTake)
		}
		lines = append(lines, "("+from+ShortDate(t.CreatedAt, in.Loc)+")")
		parts = append(parts, strings.Join(lines, "\n"))
	}
	if len(in.Meetings) > 0 {
		lines := []string{"📅 Сегодня:"}
		for _, m := range in.Meetings {
			line := "— " + m.Title
			if m.Time != "" {
				line = "— " + m.Time + " " + m.Title
			}
			lines = append(lines, line)
			for _, p := range m.People {
				lines = append(lines, "   "+p)
			}
		}
		parts = append(parts, strings.Join(lines, "\n"))
	}
	if len(in.Birthdays) > 0 {
		lines := make([]string, len(in.Birthdays))
		for i, b := range in.Birthdays {
			lines[i] = birthdayLine(b)
		}
		parts = append(parts, "🎂 Дни рождения:\n"+strings.Join(lines, "\n"))
	}
	if in.Question != "" {
		parts = append(parts, "🤔 Вопрос дня: "+in.Question+"\nОтветьте текстом или голосом, сохраню как заметку.")
	}
	if in.Pending > 0 {
		parts = append(parts, fmt.Sprintf("📥 Ещё %d %s ждут решения: раздел «Сегодня» в веб-версии.", in.Pending, pluralThoughts(in.Pending)))
	}
	return strings.Join(parts, "\n\n")
}

func birthdayLine(b Birthday) string {
	who := b.Name
	if b.RelationToMe != nil && *b.RelationToMe != "" {
		who += " (" + *b.RelationToMe + ")"
	}
	when := fmt.Sprintf("через %d дн.", b.InDays)
	switch b.InDays {
	case 0:
		when = "сегодня"
	case 1:
		when = "завтра"
	}
	line := "— " + when + ": " + who
	if b.Turns > 0 {
		line += fmt.Sprintf(", %d", b.Turns)
	}
	return line
}

func pluralThoughts(n int) string {
	mod10, mod100 := n%10, n%100
	switch {
	case mod10 == 1 && mod100 != 11:
		return "мысль"
	case mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14):
		return "мысли"
	default:
		return "мыслей"
	}
}
