// Package digest is the Sunday evening weekly digest: an AI-written look at the week's
// records plus a check of topic pages. Text and rules mirror packages/core/src/digest.ts
// and topic-lint.ts.
package digest

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/prompt"
)

// Hour is the local hour on Sunday from which the digest goes out.
const Hour = 19

// StaleDays: pages untouched this long are worth a look in the weekly check.
const StaleDays = 30

// MinItems: fewer saved items than this and the AI part is skipped.
const MinItems = 3

// DueWeek returns Monday 00:00 local of the week when it is Sunday evening in loc, else
// the zero time.
func DueWeek(now time.Time, loc *time.Location) time.Time {
	local := now.In(loc)
	if local.Weekday() != time.Sunday || local.Hour() < Hour {
		return time.Time{}
	}
	return time.Date(local.Year(), local.Month(), local.Day()-6, 0, 0, 0, 0, loc)
}

// Item is a record saved during the week.
type Item struct {
	Title   string
	Summary string
	Kind    string
}

const system = `Ты пишешь еженедельный дайджест личной базы знаний пользователя.
Тебе дают записи за неделю, пронумерованные <record n>.
Верни:
- intro: одно-два предложения, чем была занята неделя;
- themes: 2–5 тем, в которые складываются записи; для каждой короткий заголовок, вывод или связь, которую пользователь мог не заметить (не пересказ), и номера записей;
- next_step: одно конкретное действие на следующую неделю по незакрытым задачам или идеям, или null.
Пиши по-русски, коротко, на «ты», без воды и без эмодзи.
` + prompt.DataRule

var schema = json.RawMessage(`{"type":"object","properties":{
"intro":{"type":"string"},
"themes":{"type":"array","items":{"type":"object","properties":{
  "title":{"type":"string"},"insight":{"type":"string"},
  "records":{"type":"array","items":{"type":"integer"}}},
  "required":["title","insight","records"],"additionalProperties":false}},
"next_step":{"type":["string","null"]}},
"required":["intro","themes","next_step"],"additionalProperties":false}`)

type answer struct {
	Intro  string `json:"intro"`
	Themes []struct {
		Title   string `json:"title"`
		Insight string `json:"insight"`
		Records []int  `json:"records"`
	} `json:"themes"`
	NextStep *string `json:"next_step"`
}

const titlesPerTheme = 3

// Compose asks the smart model for the week's themes and renders plain text for Telegram.
func Compose(ctx context.Context, p ai.Provider, userID string, items []Item) (string, error) {
	records := make([]string, len(items))
	for i, it := range items {
		lines := []string{fmt.Sprintf("<record %d>", i+1)}
		if it.Kind != "" {
			lines = append(lines, "Тип: "+it.Kind)
		}
		title := it.Title
		if title == "" {
			title = "без названия"
		}
		lines = append(lines, "Заголовок: "+prompt.Neutralize(title))
		if it.Summary != "" {
			lines = append(lines, "Суть: "+prompt.Neutralize(it.Summary))
		}
		records[i] = strings.Join(append(lines, "</record>"), "\n")
	}
	var out answer
	err := p.GenerateObject(ctx, ai.ObjectRequest{
		Call:      ai.Call{Purpose: "weekly_digest", UserID: userID},
		Tier:      ai.Smart,
		System:    system,
		Prompt:    strings.Join(records, "\n\n"),
		Schema:    schema,
		MaxTokens: 3000,
	}, &out)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(out.Intro) == "" {
		return "", fmt.Errorf("%w: empty intro", ai.ErrOutput)
	}
	lines := []string{fmt.Sprintf("🗓 Итоги недели · записей: %d", len(items)), "", strings.TrimSpace(out.Intro)}
	for i, th := range out.Themes {
		if i == 5 {
			break
		}
		var titles []string
		for _, n := range th.Records {
			if n >= 1 && n <= len(items) && items[n-1].Title != "" && len(titles) < titlesPerTheme {
				titles = append(titles, items[n-1].Title)
			}
		}
		lines = append(lines, "", fmt.Sprintf("• %s: %s", strings.TrimSpace(th.Title), strings.TrimSpace(th.Insight)))
		if len(titles) > 0 {
			lines = append(lines, "  ("+strings.Join(titles, "; ")+")")
		}
	}
	if out.NextStep != nil && strings.TrimSpace(*out.NextStep) != "" {
		lines = append(lines, "", "👉 "+strings.TrimSpace(*out.NextStep))
	}
	return strings.Join(lines, "\n"), nil
}

// Page is a topic page as the weekly check sees it.
type Page struct {
	Title     string
	Updated   bool // written during the week
	Created   bool // created during the week
	Disputed  bool // body marks a contradiction
	WrittenAt time.Time
	Stale     bool // untouched for StaleDays
	Thin      bool // one source, no links in, no children, older than the week
}

const lintLimit = 3

// Lint is the weekly check of topic pages; "" when there is nothing to say.
// Pages come oldest written first, like topicLintStats.
func Lint(pages []Page, now time.Time) string {
	var grown, created, disputed, stale, thin []string
	for _, pg := range pages {
		q := "«" + pg.Title + "»"
		if pg.Updated && pg.Created {
			created = append(created, q)
		} else if pg.Updated {
			grown = append(grown, q)
		}
		if pg.Disputed && len(disputed) < lintLimit {
			disputed = append(disputed, q)
		}
		if pg.Stale && len(stale) < lintLimit {
			days := int(now.Sub(pg.WrittenAt).Hours() / 24)
			stale = append(stale, fmt.Sprintf("%s (%d дн.)", q, days))
		}
		if pg.Thin && len(thin) < lintLimit {
			thin = append(thin, q)
		}
	}
	var lines []string
	if len(grown) > 0 {
		lines = append(lines, "📈 Дописаны: "+strings.Join(first(grown, 5), ", "))
	}
	if len(created) > 0 {
		lines = append(lines, "🌱 Новые темы: "+strings.Join(first(created, 5), ", "))
	}
	if len(disputed) > 0 {
		lines = append(lines, "⚠️ Есть противоречия, стоит решить, кто прав: "+strings.Join(disputed, ", "))
	}
	if len(stale) > 0 {
		lines = append(lines, "💤 Давно не обновлялись: "+strings.Join(stale, ", ")+". Ещё актуально?")
	}
	if len(thin) > 0 {
		lines = append(lines, "🌿 Тонкие темы из одной мысли: "+strings.Join(thin, ", ")+". Добавить материал или забыть?")
	}
	if len(lines) == 0 {
		return ""
	}
	return strings.Join(append([]string{"🧹 Проверка тем", ""}, lines...), "\n")
}

func first(xs []string, n int) []string {
	if len(xs) > n {
		return xs[:n]
	}
	return xs
}
