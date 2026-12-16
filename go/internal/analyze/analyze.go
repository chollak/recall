// Package analyze gives a record its title, summary, tags, kind, folder, tidy text,
// reminder time and people. It mirrors packages/core/src/analyze.ts.
package analyze

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/prompt"
)

// Person is someone the record names.
type Person struct {
	Name    string `json:"name"`
	Context string `json:"context"`
	// Known: the user knows them personally.
	Known bool `json:"known"`
}

// Relation is "who knows whom" between people of one record.
type Relation struct {
	A        string `json:"a"`
	B        string `json:"b"`
	Relation string `json:"relation"`
}

// Analysis is the cleaned-up answer.
type Analysis struct {
	Title, Summary string
	Tags           []string
	Kind, Para     string
	// CleanText is the user's own thought, tidied; "" for links and forwarded posts.
	CleanText string
	// RemindAt is set only when it is in the future.
	RemindAt  *time.Time
	People    []Person
	Relations []Relation
}

// Input is one record to analyse.
type Input struct {
	UserID, Text, SourceURL, PageTitle string
	ExistingTags                       []string
	Loc                                *time.Location
	Now                                time.Time
}

var system = `Ты разбираешь записи для личной базы знаний.
Верни:
- title: короткий понятный заголовок (до 80 символов), на языке записи;
- summary: суть в 1–3 предложениях, без воды и без «в статье говорится»; сохраняй имена людей, названия команд, компаний и проектов;
- tags: 2–5 тегов, строчными буквами, существительные в именительном падеже, без #, на языке записи;
- kind: idea (идея), task (что сделать), reminder (просит напомнить), contact (про человека или знакомство), note (всё остальное);
- para: project (цель с результатом), area (постоянная сфера: здоровье, работа, семья), resource (материал по теме), archive (неактуально), inbox (непонятно);
- clean_text: если это собственная мысль пользователя (заметка или расшифровка голоса), перепиши её аккуратно: исправь опечатки, убери слова-паразиты и повторы, сохрани смысл, голос и язык автора, ничего не добавляй. Для ссылок и пересланных постов верни null;
- remind_at: если пользователь просит напомнить, локальное время в формате YYYY-MM-DDTHH:mm относительно текущего момента; если время не названо, 09:00; иначе null;
- people: люди, упомянутые по имени (не авторы статей и не знаменитости), с короткой пометкой, кто это и в каком контексте; known = true, если пользователь знает человека лично (встречался, работает, дружит, родня), false, если знает только понаслышке или через другого; иначе пустой список;
- relations: кто из людей этой записи знает друг друга, если это сказано (например «Азиз знает Бобура», «Лола работает с Дилшодом»): имена a и b как в people и коротко, кем они друг другу приходятся; иначе пустой список.
Используй существующие теги пользователя, если они подходят по смыслу, вместо синонимов.
` + prompt.DataRule

var schema = json.RawMessage(`{"type":"object","additionalProperties":false,
"required":["title","summary","tags","kind","para","clean_text","remind_at","people","relations"],
"properties":{
"title":{"type":"string"},"summary":{"type":"string"},
"tags":{"type":"array","items":{"type":"string"}},
"kind":{"type":"string","enum":["idea","task","note","reminder","contact"]},
"para":{"type":"string","enum":["inbox","project","area","resource","archive"]},
"clean_text":{"type":["string","null"]},"remind_at":{"type":["string","null"]},
"people":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["name","context","known"],
  "properties":{"name":{"type":"string"},"context":{"type":"string"},"known":{"type":"boolean"}}}},
"relations":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["a","b","relation"],
  "properties":{"a":{"type":"string"},"b":{"type":"string"},"relation":{"type":"string"}}}}}}`)

type raw struct {
	Title     string     `json:"title"`
	Summary   string     `json:"summary"`
	Tags      []string   `json:"tags"`
	Kind      string     `json:"kind"`
	Para      string     `json:"para"`
	CleanText *string    `json:"clean_text"`
	RemindAt  *string    `json:"remind_at"`
	People    []Person   `json:"people"`
	Relations []Relation `json:"relations"`
}

var kinds = map[string]bool{"idea": true, "task": true, "note": true, "reminder": true, "contact": true}
var paras = map[string]bool{"inbox": true, "project": true, "area": true, "resource": true, "archive": true}

// Item analyses one record on the fast tier.
func Item(ctx context.Context, p ai.Provider, in Input) (Analysis, error) {
	loc := in.Loc
	if loc == nil {
		loc, _ = time.LoadLocation("Asia/Tashkent")
	}
	now := in.Now
	if now.IsZero() {
		now = time.Now()
	}
	parts := []string{fmt.Sprintf("Сейчас: %s (%s)", DescribeNow(now, loc), loc.String())}
	if in.SourceURL != "" {
		parts = append(parts, "Ссылка: "+in.SourceURL)
	}
	if in.PageTitle != "" {
		parts = append(parts, "Заголовок страницы: "+in.PageTitle)
	}
	if len(in.ExistingTags) > 0 {
		parts = append(parts, "Теги пользователя: "+strings.Join(in.ExistingTags, ", "))
	}
	parts = append(parts, prompt.Fence("record", in.Text))
	var r raw
	err := p.GenerateObject(ctx, ai.ObjectRequest{
		Call: ai.Call{Purpose: "analyze_item", UserID: in.UserID}, Tier: ai.Fast,
		System: system, Prompt: strings.Join(parts, "\n\n"), Schema: schema, MaxTokens: 2000,
	}, &r)
	if err != nil {
		return Analysis{}, err
	}
	if strings.TrimSpace(r.Title) == "" || strings.TrimSpace(r.Summary) == "" || !kinds[r.Kind] || !paras[r.Para] {
		return Analysis{}, fmt.Errorf("%w: analysis misses title, summary, kind or para", ai.ErrOutput)
	}
	a := Analysis{Title: cut(r.Title, 200), Summary: cut(r.Summary, 1200), Tags: NormalizeTags(r.Tags), Kind: r.Kind, Para: r.Para}
	if r.CleanText != nil {
		a.CleanText = strings.TrimSpace(*r.CleanText)
	}
	if r.RemindAt != nil {
		if at, ok := LocalToUTC(*r.RemindAt, loc); ok && at.After(now) {
			a.RemindAt = &at
		}
	}
	for i, p := range r.People {
		if i == 5 {
			break
		}
		if name := strings.TrimSpace(p.Name); name != "" {
			a.People = append(a.People, Person{Name: name, Context: strings.TrimSpace(p.Context), Known: p.Known})
		}
	}
	for i, rel := range r.Relations {
		if i == 5 {
			break
		}
		x, y := strings.TrimSpace(rel.A), strings.TrimSpace(rel.B)
		if x != "" && y != "" && !strings.EqualFold(x, y) {
			a.Relations = append(a.Relations, Relation{A: x, B: y, Relation: strings.TrimSpace(rel.Relation)})
		}
	}
	return a, nil
}

func cut(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

var (
	hashes = regexp.MustCompile(`^#+`)
	blanks = regexp.MustCompile(`\s+`)
)

// NormalizeTags makes «Python», «python » and «#python» one tag; at most 5.
func NormalizeTags(tags []string) []string {
	seen := map[string]bool{}
	var out []string
	for _, t := range tags {
		tag := strings.ToLower(blanks.ReplaceAllString(hashes.ReplaceAllString(strings.TrimSpace(t), ""), " "))
		if tag != "" && !seen[tag] {
			seen[tag] = true
			out = append(out, tag)
		}
	}
	if len(out) > 5 {
		out = out[:5]
	}
	return out
}

var localTime = regexp.MustCompile(`^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$`)

// LocalToUTC reads "2026-12-12T09:00" as wall-clock time in loc.
func LocalToUTC(local string, loc *time.Location) (time.Time, bool) {
	if !localTime.MatchString(strings.TrimSpace(local)) {
		return time.Time{}, false
	}
	t, err := time.ParseInLocation("2006-01-02T15:04", strings.TrimSpace(local), loc)
	if err != nil {
		return time.Time{}, false
	}
	return t.UTC(), true
}

var weekdays = [...]string{"воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"}

// DescribeNow is "2026-12-09 02:30, вторник" in loc, for prompts that resolve "завтра в 9".
func DescribeNow(now time.Time, loc *time.Location) string {
	l := now.In(loc)
	return l.Format("2006-01-02 15:04") + ", " + weekdays[l.Weekday()]
}
