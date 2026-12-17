// Package topics keeps the person's wiki: thoughts are routed to 1–3 topic pages and written
// into them with numbered citations. It mirrors packages/core/src/topics.ts.
package topics

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/prompt"
)

const (
	// MaxPerRecord pages one record may touch; more spreads a single idea too thin.
	MaxPerRecord = 3
	// SplitAtChars: past this length a page asks the model to move a subtopic out.
	SplitAtChars = 7000
	// maxShrink: a rewrite may not drop more than this share of the old text, unless it split.
	maxShrink = 0.4
)

// Source is a thought written into a page.
type Source struct {
	Title, Body, UserTake string
}

// Page kinds, as in the topic_kind enum.
const (
	KindTopic   = "topic"
	KindPerson  = "person"
	KindProject = "project"
)

// Candidate is an existing page offered to the router.
type Candidate struct {
	ID, Title, Summary string
}

// Plan says where some of the record's thoughts go: an existing page (TopicID) or a new one.
type Plan struct {
	TopicID  string // "" for a new page
	Title    string // new page only
	Summary  string // new page only
	ParentID string // new page only, "" for top level
	Kind     string // new page only: KindTopic, KindPerson or KindProject
	// Thoughts are 1-based numbers in the list given to Route.
	Thoughts []int
}

var routeSystem = fmt.Sprintf(`Ты ведёшь личную вики человека: страницы тем, в которые складываются его мысли.
Тебе дают новые мысли (по номерам) и список существующих страниц (по номерам).
Реши, в какие 1–%d страницы дописать эти мысли.
- Предпочитай существующие страницы. Новую страницу заводи, только если ни одна не подходит.
- Название новой страницы — короткое имя темы, 1–4 слова, с большой буквы, например «Service-credit», «Вторые мозги», «Маркетинг». Не утверждение и не предложение.
- kind новой страницы: "person" — страница об одном конкретном человеке из жизни владельца (название — его имя и фамилия, как в контактах, например «Азиз Каримов»); "project" — проект владельца с целью и результатом (работа, стартап, ремонт, переезд); иначе "topic". Знаменитости и авторы книг — это "topic", не "person".
- Если новая тема — часть существующей большой темы, укажи её в parent.
- newSummary — одно предложение, о чём страница.
- Для существующей страницы newTitle, newSummary, parent и kind — null.
- Мысль может попасть в несколько страниц, но только если она действительно важна для каждой.
- Бытовые мелочи без темы никуда не дописывай: верни пустой список.
%s`, MaxPerRecord, prompt.DataRule)

var routeSchema = json.RawMessage(`{"type":"object","additionalProperties":false,"required":["updates"],
"properties":{"updates":{"type":"array","items":{"type":"object","additionalProperties":false,
"required":["page","newTitle","newSummary","parent","kind","thoughts"],"properties":{
"kind":{"type":["string","null"],"enum":["topic","person","project",null]},
"page":{"type":["integer","null"]},"newTitle":{"type":["string","null"]},"newSummary":{"type":["string","null"]},
"parent":{"type":["integer","null"]},"thoughts":{"type":"array","items":{"type":"integer"}}}}}}}`)

type routeAnswer struct {
	Updates []struct {
		Page       *int    `json:"page"`
		NewTitle   *string `json:"newTitle"`
		NewSummary *string `json:"newSummary"`
		Parent     *int    `json:"parent"`
		Kind       *string `json:"kind"`
		Thoughts   []int   `json:"thoughts"`
	} `json:"updates"`
}

// Route decides which pages a record's thoughts belong to, existing or new.
func Route(ctx context.Context, p ai.Provider, userID string, thoughts []Source, candidates []Candidate) ([]Plan, error) {
	if len(candidates) > 40 {
		candidates = candidates[:40]
	}
	if len(thoughts) > 10 {
		thoughts = thoughts[:10]
	}
	lines := make([]string, len(thoughts))
	for i, t := range thoughts {
		lines[i] = fmt.Sprintf("%d. %s — %s", i+1, t.Title, t.Body)
	}
	pages := "Страниц пока нет."
	if len(candidates) > 0 {
		cl := make([]string, len(candidates))
		for i, c := range candidates {
			cl[i] = fmt.Sprintf("%d. %s", i+1, c.Title)
			if c.Summary != "" {
				cl[i] += " — " + c.Summary
			}
		}
		pages = "Существующие страницы:\n" + strings.Join(cl, "\n")
	}
	var r routeAnswer
	if err := p.GenerateObject(ctx, ai.ObjectRequest{
		Call: ai.Call{Purpose: "route_topics", UserID: userID}, Tier: ai.Fast, System: routeSystem,
		Prompt: "Новые мысли:\n" + prompt.Neutralize(strings.Join(lines, "\n")) + "\n\n" + pages,
		Schema: routeSchema, MaxTokens: 800,
	}, &r); err != nil {
		return nil, err
	}
	var plans []Plan
	seen := map[string]bool{}
	for _, u := range r.Updates {
		var nums []int
		dup := map[int]bool{}
		for _, n := range u.Thoughts {
			if n >= 1 && n <= len(thoughts) && !dup[n] {
				dup[n] = true
				nums = append(nums, n)
			}
		}
		if len(nums) == 0 {
			continue
		}
		if u.Page != nil && *u.Page >= 1 && *u.Page <= len(candidates) {
			id := candidates[*u.Page-1].ID
			if seen[id] {
				continue
			}
			seen[id] = true
			plans = append(plans, Plan{TopicID: id, Thoughts: nums})
		} else {
			title := ""
			if u.NewTitle != nil {
				title = CleanTitle(*u.NewTitle)
			}
			key := strings.ToLower(title)
			if title == "" || seen[key] {
				continue
			}
			seen[key] = true
			plan := Plan{Title: title, Thoughts: nums, Kind: KindTopic}
			if u.Kind != nil && (*u.Kind == KindPerson || *u.Kind == KindProject) {
				plan.Kind = *u.Kind
			}
			if u.NewSummary != nil {
				plan.Summary = strings.TrimSpace(*u.NewSummary)
			}
			if u.Parent != nil && *u.Parent >= 1 && *u.Parent <= len(candidates) {
				plan.ParentID = candidates[*u.Parent-1].ID
			}
			plans = append(plans, plan)
		}
		if len(plans) == MaxPerRecord {
			break
		}
	}
	return plans, nil
}

var (
	titleJunk = regexp.MustCompile(`[\[\]#|^\\/:*?"<>]`)
	spaces    = regexp.MustCompile(`\s+`)
	leadingH1 = regexp.MustCompile(`^#\s+[^\n]*\n+`)
	wikiLink  = regexp.MustCompile(`\[\[([^\]|]+)(?:\|[^\]]*)?\]\]`)
	citation  = regexp.MustCompile(`\[(\d+(?:\s*,\s*\d+)*)\]`)
	listSplit = regexp.MustCompile(`\s*,\s*`)
)

// CleanTitle makes a page title work as a [[link]] and a file name.
func CleanTitle(title string) string {
	t := strings.TrimSpace(spaces.ReplaceAllString(titleJunk.ReplaceAllString(title, " "), " "))
	return cut(t, 80)
}

// Rewrite is the model's new page text, with an optional subtopic moved out.
type Rewrite struct {
	Summary, Body string
	Split         *Split
	Facts         []NewFact
}

// Fact is a dated statement already on the page, numbered from 1 for the model.
type Fact struct {
	Statement string
	Observed  time.Time
}

// NewFact is a statement learned from one of the new thoughts. Replaces are numbers of
// current facts it makes out of date: they move to the page's «История».
type NewFact struct {
	Statement string
	Ref       int
	Replaces  []int
}

// MaxNewFacts a rewrite may add; a page is not a transcript.
const MaxNewFacts = 8

// Split is a subtopic moved onto its own child page.
type Split struct {
	Title, Summary, Body string
}

var rewriteSystem = fmt.Sprintf(`Ты ведёшь страницу личной вики человека в Markdown. Тебе дают текущий текст страницы и новые мысли с номерами источников.
Впиши новые мысли в страницу:
- Дописывай и уточняй, а не переписывай с нуля. Всё ценное из текущего текста сохрани.
- Структура: короткое введение в 1–2 предложения, дальше разделы «## …» по подтемам. Списки и короткие абзацы. Без заголовка «# …» в начале: название страницы показывается отдельно.
- Каждый факт или вывод из мысли помечай номером источника в квадратных скобках: [3]. Номера уже стоящих ссылок не меняй и не придумывай новых номеров.
- Текст страницы описывает, как обстоят дела сейчас. Если новая мысль сообщает, что что-то изменилось со временем (цена, должность, план, решение), перепиши текст под новое положение дел, а старый факт укажи в replaces: он уйдёт в раздел «История».
- Если новая мысль спорит с написанным и непонятно, что верно, не стирай старое: добавь «⚠️ Противоречие:» с обоими вариантами и их источниками.
- facts — до %d коротких проверяемых утверждений из новых мыслей (кто, что, сколько, когда), каждое с номером источника source. replaces — номера текущих фактов, которые это утверждение отменяет, иначе пустой список. Мнения и общие рассуждения фактами не считаются.
- Раздел «## История» ведёт программа: не пиши его.
- Мнение человека (его take) — самое ценное, выделяй его как «Моё мнение: …».
- На другие страницы ссылайся как [[Название]], только на страницы из списка.
- summary — одно предложение, о чём страница сейчас.
- Если текст длиннее %d символов, вынеси самую большую подтему в split: её название, summary и полный текст с теми же номерами источников, а в основной странице оставь 1–2 предложения и ссылку [[Название подтемы]]. Иначе split = null.
- Пиши по-русски, сжато, без воды и без «в статье говорится».
%s`, MaxNewFacts, SplitAtChars, prompt.DataRule)

var rewriteSchema = json.RawMessage(`{"type":"object","additionalProperties":false,"required":["summary","body","split","facts"],
"properties":{"summary":{"type":"string"},"body":{"type":"string"},
"facts":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["statement","source","replaces"],
  "properties":{"statement":{"type":"string"},"source":{"type":"integer"},"replaces":{"type":"array","items":{"type":"integer"}}}}},
"split":{"anyOf":[{"type":"null"},{"type":"object","additionalProperties":false,"required":["title","summary","body"],
  "properties":{"title":{"type":"string"},"summary":{"type":"string"},"body":{"type":"string"}}}]}}}`)

// RewriteInput is a page and the numbered thoughts to write into it.
type RewriteInput struct {
	UserID, Title, Summary, Body string
	Sources                      []Source
	Refs                         []int // Refs[i] is Sources[i]'s citation number
	OtherTitles                  []string
	Facts                        []Fact // current facts, numbered from 1
	Kind                         string // KindPerson and KindProject pages get their own outline
}

// kindHint shapes a person's or a project's page; a topic page needs none.
func kindHint(kind string) string {
	switch kind {
	case KindPerson:
		return "Это страница о человеке из жизни владельца. Разделы по мере появления сведений: кто он и как связан с владельцем, работа, договорённости и обещания, что важно помнить при встрече."
	case KindProject:
		return "Это страница проекта владельца. Разделы по мере появления сведений: цель и результат, текущее состояние, решения, следующие шаги, люди."
	}
	return ""
}

// RewritePage writes new thoughts into a page, keeping what is there.
func RewritePage(ctx context.Context, p ai.Provider, in RewriteInput) (Rewrite, error) {
	body := in.Body
	if body == "" {
		body = "(пока пусто)"
	}
	lines := make([]string, len(in.Sources))
	for i, s := range in.Sources {
		lines[i] = fmt.Sprintf("[%d] %s — %s", in.Refs[i], s.Title, s.Body)
		if s.UserTake != "" {
			lines[i] += "\n    Мнение человека: " + s.UserTake
		}
	}
	others := "Других страниц пока нет."
	if len(in.OtherTitles) > 0 {
		t := in.OtherTitles
		if len(t) > 60 {
			t = t[:60]
		}
		others = "Другие страницы: " + strings.Join(t, "; ")
	}
	facts := ""
	if len(in.Facts) > 0 {
		fl := make([]string, len(in.Facts))
		for i, f := range in.Facts {
			fl[i] = fmt.Sprintf("%d. (%s) %s", i+1, f.Observed.Format("2006-01-02"), f.Statement)
		}
		facts = "Текущие факты страницы:\n" + prompt.Neutralize(strings.Join(fl, "\n"))
	}
	about := ""
	if in.Summary != "" {
		about = "О чём: " + in.Summary
	}
	var r struct {
		Summary string `json:"summary"`
		Body    string `json:"body"`
		Split   *struct {
			Title   string `json:"title"`
			Summary string `json:"summary"`
			Body    string `json:"body"`
		} `json:"split"`
		Facts []struct {
			Statement string `json:"statement"`
			Source    int    `json:"source"`
			Replaces  []int  `json:"replaces"`
		} `json:"facts"`
	}
	if err := p.GenerateObject(ctx, ai.ObjectRequest{
		Call: ai.Call{Purpose: "write_topic", UserID: in.UserID}, Tier: ai.Fast, System: rewriteSystem,
		Prompt: prompt.Join("Страница: "+in.Title, kindHint(in.Kind), about, prompt.Fence("page", StripHistory(body)), facts,
			"Новые мысли:\n"+prompt.Neutralize(strings.Join(lines, "\n")), others),
		Schema: rewriteSchema, MaxTokens: 6000,
	}, &r); err != nil {
		return Rewrite{}, err
	}
	out := Rewrite{Summary: strings.TrimSpace(r.Summary), Body: StripHistory(stripHeading(strings.TrimSpace(r.Body)))}
	known := map[int]bool{}
	for _, ref := range in.Refs {
		known[ref] = true
	}
	for _, f := range r.Facts {
		st := cut(strings.TrimSpace(spaces.ReplaceAllString(f.Statement, " ")), 300)
		if st == "" || !known[f.Source] || len(out.Facts) == MaxNewFacts {
			continue
		}
		nf := NewFact{Statement: st, Ref: f.Source}
		for _, n := range f.Replaces {
			if n >= 1 && n <= len(in.Facts) {
				nf.Replaces = append(nf.Replaces, n)
			}
		}
		out.Facts = append(out.Facts, nf)
	}
	if out.Summary == "" || out.Body == "" {
		return Rewrite{}, fmt.Errorf("%w: page rewrite misses summary or body", ai.ErrOutput)
	}
	if s := r.Split; s != nil {
		split := Split{Title: CleanTitle(s.Title), Summary: strings.TrimSpace(s.Summary), Body: stripHeading(strings.TrimSpace(s.Body))}
		if split.Title == "" || split.Summary == "" || split.Body == "" {
			return Rewrite{}, fmt.Errorf("%w: split page misses title, summary or body", ai.ErrOutput)
		}
		out.Split = &split
	}
	return out, nil
}

func stripHeading(body string) string { return leadingH1.ReplaceAllString(body, "") }

// HistoryHeading opens the page section the program keeps: facts that are no longer true.
const HistoryHeading = "## История"

// StripHistory drops the «История» section, which is rebuilt from facts on every write.
func StripHistory(body string) string {
	if i := strings.Index(body, "\n"+HistoryHeading); i >= 0 {
		return strings.TrimSpace(body[:i])
	}
	if strings.HasPrefix(body, HistoryHeading) {
		return ""
	}
	return body
}

// Past is a fact that stopped being true.
type Past struct {
	Statement        string
	Observed, Ending time.Time
	Ref              int // 0 when the source is gone
}

// WithHistory appends the «История» section, newest change first; past is in any order.
func WithHistory(body string, past []Past) string {
	body = StripHistory(body)
	if len(past) == 0 {
		return body
	}
	sort.SliceStable(past, func(i, j int) bool { return past[i].Ending.After(past[j].Ending) })
	lines := []string{body, "", HistoryHeading, ""}
	for _, p := range past {
		line := fmt.Sprintf("- %s–%s: %s", p.Observed.Format("02.01.2006"), p.Ending.Format("02.01.2006"), p.Statement)
		if p.Ref > 0 {
			line += fmt.Sprintf(" [%d]", p.Ref)
		}
		lines = append(lines, line)
	}
	return strings.Join(lines, "\n")
}

// LostTooMuch is true when a rewrite threw away too much of the old page and moved nothing out.
func LostTooMuch(oldBody string, r Rewrite) bool {
	n := utf8.RuneCountInString(oldBody)
	if r.Split != nil || n < 400 {
		return false
	}
	return float64(utf8.RuneCountInString(r.Body)) < float64(n)*(1-maxShrink)
}

// WikiLinks are the titles linked with [[Title]] or [[Title|label]], in order, once each.
func WikiLinks(body string) []string {
	var out []string
	seen := map[string]bool{}
	for _, m := range wikiLink.FindAllStringSubmatch(body, -1) {
		if t := strings.TrimSpace(m[1]); t != "" && !seen[t] {
			seen[t] = true
			out = append(out, t)
		}
	}
	return out
}

// citations finds [3] and [3, 5], skipping wiki links ([[...]]): Go's regexp has no
// lookaround, so the neighbouring brackets are checked by hand.
func citations(body string) [][]int {
	var out [][]int
	for _, m := range citation.FindAllStringSubmatchIndex(body, -1) {
		if (m[0] > 0 && body[m[0]-1] == '[') || (m[1] < len(body) && body[m[1]] == ']') {
			continue
		}
		out = append(out, m)
	}
	return out
}

func numbers(list string) []int {
	var nums []int
	for _, s := range listSplit.Split(strings.TrimSpace(list), -1) {
		if n, err := strconv.Atoi(s); err == nil {
			nums = append(nums, n)
		}
	}
	return nums
}

// CitedRefs are the citation numbers used in a text, ascending.
func CitedRefs(body string) []int {
	seen := map[int]bool{}
	var out []int
	for _, m := range citations(body) {
		for _, n := range numbers(body[m[2]:m[3]]) {
			if !seen[n] {
				seen[n] = true
				out = append(out, n)
			}
		}
	}
	sort.Ints(out)
	return out
}

// RenumberCitations rewrites citation numbers by m; numbers missing from it are dropped.
func RenumberCitations(body string, m map[int]int) string {
	var b strings.Builder
	last := 0
	for _, c := range citations(body) {
		b.WriteString(body[last:c[0]])
		var kept []string
		for _, n := range numbers(body[c[2]:c[3]]) {
			if to, ok := m[n]; ok {
				kept = append(kept, strconv.Itoa(to))
			}
		}
		if len(kept) > 0 {
			b.WriteString("[" + strings.Join(kept, ", ") + "]")
		}
		last = c[1]
	}
	b.WriteString(body[last:])
	return b.String()
}

// EmbeddingInput is the text that represents a page in embeddings.
func EmbeddingInput(title, summary string) string { return title + "\n" + summary }

func cut(s string, max int) string {
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	return string([]rune(s)[:max])
}
