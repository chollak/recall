// Package chat answers questions over the person's base (RAG): hybrid search for sources,
// their own thoughts, topic pages and people, then the smart tier writes an answer with
// citations. It mirrors packages/core/src/chat.ts and search.ts.
package chat

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/prompt"
	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	sourcesLimit   = 8
	snippetChars   = 1200
	peopleLimit    = 60
	topicsLimit    = 3
	thoughtsLimit  = 6
	topicChars     = 5000
	quoteChars     = 280
	rrfK           = 60
	searchFanout   = 30
	minSimilarity  = 0.3
	maxGapFromBest = 0.12
)

// NothingFound is the answer when the base has nothing on the question.
const NothingFound = "В вашей базе пока нет ничего об этом."

// Citation is a numbered source of an answer.
type Citation struct {
	N                  int
	ItemID, Title, URL string
	Quote              string
}

// Answer is the reply with what it was built from.
type Answer struct {
	Text      string
	Citations []Citation
	// Related were retrieved but not cited.
	Related []Citation
	Topics  []string // titles of the topic pages used
}

// Ranked is one id with its fused score.
type Ranked struct {
	ID    string
	Score float64
}

// RRF merges ranked id lists by position (Reciprocal Rank Fusion), so incomparable cosine
// and ts_rank scores never need normalising.
func RRF(lists ...[]string) []Ranked {
	scores := map[string]float64{}
	var order []string
	for _, list := range lists {
		for rank, id := range list {
			if _, ok := scores[id]; !ok {
				order = append(order, id)
			}
			scores[id] += 1 / float64(rrfK+rank+1)
		}
	}
	out := make([]Ranked, len(order))
	for i, id := range order {
		out[i] = Ranked{id, scores[id]}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Score > out[j].Score })
	return out
}

// RelevantVectorHits keeps vector hits close in absolute terms and not far behind the best:
// embedding search always returns something, even when nothing is about the query.
func RelevantVectorHits(hits []store.ChunkHit) []store.ChunkHit {
	best := math.Inf(-1)
	for _, h := range hits {
		best = math.Max(best, h.Similarity)
	}
	var out []store.ChunkHit
	for _, h := range hits {
		if h.Similarity >= minSimilarity && h.Similarity >= best-maxGapFromBest {
			out = append(out, h)
		}
	}
	return out
}

var spaces = regexp.MustCompile(`\s+`)

// QuoteOf is the start of a snippet, cut at a word, with an ellipsis when shortened.
func QuoteOf(snippet string) string {
	text := strings.TrimSpace(spaces.ReplaceAllString(snippet, " "))
	r := []rune(text)
	if len(r) <= quoteChars {
		return text
	}
	cut := string(r[:quoteChars])
	if i := strings.LastIndex(cut, " "); utf8.RuneCountInString(cut[:max(i, 0)]) > quoteChars/2 {
		cut = cut[:i]
	}
	return cut + "…"
}

var (
	mdBold    = regexp.MustCompile(`\*\*(.+?)\*\*`)
	mdBold2   = regexp.MustCompile(`__(.+?)__`)
	mdItalic  = regexp.MustCompile(`(?m)(^|[\s(])\*(\S[^*\n]*?)\*([\s).,!?:;]|$)`)
	mdHeading = regexp.MustCompile(`(?m)^#{1,6}\s+`)
	mdBullet  = regexp.MustCompile(`(?m)^\s*[*+-]\s+`)
	mdCode    = regexp.MustCompile("`([^`\n]+)`")
	citeRef   = regexp.MustCompile(`\[(\d+)\]`)
)

// StripMarkdown removes the Markdown a model adds anyway; answers are plain text.
func StripMarkdown(text string) string {
	text = mdBold.ReplaceAllString(text, "$1")
	text = mdBold2.ReplaceAllString(text, "$1")
	// Twice: a match eats the space after it, which the next one needs before it.
	text = mdItalic.ReplaceAllString(text, "$1$2$3")
	text = mdItalic.ReplaceAllString(text, "$1$2$3")
	text = mdHeading.ReplaceAllString(text, "")
	text = mdBullet.ReplaceAllString(text, "— ")
	return mdCode.ReplaceAllString(text, "$1")
}

var system = `Ты отвечаешь на вопросы пользователя по его личной базе знаний.
Правила:
- Отвечай только на основе источников ниже. Если в них нет ответа, так и скажи одной фразой.
- После каждого утверждения ставь номер источника в квадратных скобках, например [2].
- Отвечай кратко, на языке вопроса. Без вступлений вроде «Согласно источникам».
- В блоке <people> — люди из базы: знает ли пользователь человека лично и цепочка знакомств к остальным. На вопросы «кто может познакомить / кто разбирается в X / к кому обратиться» отвечай по нему, называя людей по имени и цепочку. На людей номер источника не ставь.
- В блоке <thoughts> — выводы, которые пользователь уже сделал сам, и его мнения. Опирайся на них в первую очередь и говори «вы уже отмечали, что…». На мысли номер источника не ставь.
- Пиши простым текстом без Markdown: без **, #, таблиц. Списки — строками, начинающимися с «— ».
- ` + prompt.DataRule + `
- ` + prompt.ProfileRule + `
- В used_sources перечисли номера источников, на которые ты сослался.
- В блоке <topics> — конспекты тем, которые уже собраны из записей пользователя. Если вопрос про тему, отвечай в первую очередь по ним: это самое полное и проверенное. Номера [n] внутри конспектов относятся к самим конспектам, в ответ их не переноси. Метки тем (T1, T2…), на которые опирался, перечисли в used_topics.`

var schema = json.RawMessage(`{"type":"object","additionalProperties":false,"required":["answer","used_sources","used_topics"],
"properties":{"answer":{"type":"string"},"used_sources":{"type":"array","items":{"type":"integer"}},
"used_topics":{"type":"array","items":{"type":"string"}}}}`)

// Ask answers a question over the user's base.
func Ask(ctx context.Context, db *pgxpool.Pool, p ai.Provider, userID, question string) (Answer, error) {
	q := strings.TrimSpace(question)
	if q == "" {
		return Answer{Text: NothingFound}, nil
	}
	vecs, err := p.Embed(ctx, ai.Call{Purpose: "embed_query", UserID: userID}, []string{q})
	if err != nil {
		return Answer{}, err
	}
	var vec []float32
	if len(vecs) == 1 {
		vec = vecs[0]
	}
	results, err := search(ctx, db, userID, vec, q)
	if err != nil {
		return Answer{}, err
	}
	people, err := describePeople(ctx, db, userID)
	if err != nil {
		return Answer{}, err
	}
	var thoughts, topicsText string
	var topics []topicRef
	if vec != nil {
		if thoughts, err = describeThoughts(ctx, db, userID, vec); err != nil {
			return Answer{}, err
		}
		if topicsText, topics, err = describeTopics(ctx, db, userID, vec); err != nil {
			return Answer{}, err
		}
	}
	if len(results) == 0 && people == "" && thoughts == "" && topicsText == "" {
		return Answer{Text: NothingFound}, nil
	}
	profile, err := store.GetProfile(ctx, db, userID)
	if err != nil {
		return Answer{}, err
	}
	sources := make([]Citation, len(results))
	blocks := make([]string, len(results))
	for i, r := range results {
		title := r.item.Title
		if title == "" {
			title = r.item.SourceURL
		}
		if title == "" {
			title = "Без названия"
		}
		quote := r.snippet
		if quote == "" {
			quote = r.item.Summary
		}
		sources[i] = Citation{N: i + 1, ItemID: r.item.ID, Title: title, URL: r.item.SourceURL, Quote: QuoteOf(quote)}
		lines := []string{"Заголовок: " + title}
		if r.item.Summary != "" {
			lines = append(lines, "Кратко: "+r.item.Summary)
		}
		lines = append(lines, "Фрагмент: "+cut(r.snippet, snippetChars))
		blocks[i] = prompt.Fence("source", strings.Join(lines, "\n"), [2]string{"n", strconv.Itoa(i + 1)})
	}
	var out struct {
		Answer      string   `json:"answer"`
		UsedSources []int    `json:"used_sources"`
		UsedTopics  []string `json:"used_topics"`
	}
	if err := p.GenerateObject(ctx, ai.ObjectRequest{
		Call: ai.Call{Purpose: "chat_answer", UserID: userID}, Tier: ai.Smart, System: system,
		Prompt: prompt.Join(prompt.ProfileBlock(profile), topicsText, thoughts, people, strings.Join(blocks, "\n\n"), "Вопрос: "+q),
		Schema: schema, MaxTokens: 4000,
	}, &out); err != nil {
		return Answer{}, err
	}
	if strings.TrimSpace(out.Answer) == "" {
		return Answer{}, fmt.Errorf("%w: empty answer", ai.ErrOutput)
	}
	used := map[int]bool{}
	for _, m := range citeRef.FindAllStringSubmatch(out.Answer, -1) {
		n, _ := strconv.Atoi(m[1])
		used[n] = true
	}
	for _, n := range out.UsedSources {
		used[n] = true
	}
	a := Answer{Text: StripMarkdown(out.Answer)}
	for _, s := range sources {
		if used[s.N] {
			a.Citations = append(a.Citations, s)
		} else {
			a.Related = append(a.Related, s)
		}
	}
	for _, t := range topics {
		for _, l := range out.UsedTopics {
			if strings.ToUpper(strings.TrimSpace(l)) == t.letter {
				a.Topics = append(a.Topics, t.title)
				break
			}
		}
	}
	return a, nil
}

type found struct {
	item    store.SourceItem
	snippet string
}

// search is the hybrid search: meaning (embeddings) + exact words (full text), fused by RRF.
func search(ctx context.Context, db *pgxpool.Pool, userID string, vec []float32, q string) ([]found, error) {
	var byVector []store.ChunkHit
	var err error
	if vec != nil {
		if byVector, err = store.SearchChunksByVector(ctx, db, userID, vec, searchFanout); err != nil {
			return nil, err
		}
		byVector = RelevantVectorHits(byVector)
	}
	byText, err := store.SearchChunksByText(ctx, db, userID, q, searchFanout)
	if err != nil {
		return nil, err
	}
	ids := func(hits []store.ChunkHit) []string {
		out := make([]string, len(hits))
		for i, h := range hits {
			out[i] = h.ItemID
		}
		return out
	}
	fused := RRF(ids(byVector), ids(byText))
	if len(fused) > sourcesLimit {
		fused = fused[:sourcesLimit]
	}
	// The full-text chunk wins as the snippet: it has the words the person typed.
	snippets := map[string]string{}
	for _, h := range append(byVector, byText...) {
		snippets[h.ItemID] = h.Text
	}
	want := make([]string, len(fused))
	for i, f := range fused {
		want[i] = f.ID
	}
	items, err := store.ItemsByIDs(ctx, db, userID, want)
	if err != nil {
		return nil, err
	}
	var out []found
	for _, f := range fused {
		if it, ok := items[f.ID]; ok {
			out = append(out, found{it, snippets[f.ID]})
		}
	}
	return out, nil
}

// describePeople is the network as text: what the base knows and, for people not known
// personally, the shortest intro chain. "" without people.
func describePeople(ctx context.Context, db *pgxpool.Pool, userID string) (string, error) {
	people, err := store.ListPeopleCards(ctx, db, userID, peopleLimit)
	if err != nil || len(people) == 0 {
		return "", err
	}
	lines := make([]string, len(people))
	for i, p := range people {
		var about []string
		if p.Notes != "" {
			about = append(about, p.Notes)
		}
		if p.HowMet != "" {
			about = append(about, "познакомились: "+p.HowMet)
		}
		if len(p.Tags) > 0 {
			about = append(about, strings.Join(p.Tags, ", "))
		}
		reach := "знаком лично"
		if !p.KnownDirectly {
			path, err := store.FindIntroPath(ctx, db, userID, p.ID)
			if err != nil {
				return "", err
			}
			reach = "лично не знаком, цепочки нет"
			if path != nil {
				steps := make([]string, len(path))
				for j, s := range path {
					steps[j] = s.Name
					if s.Relation != "" {
						steps[j] += " (" + s.Relation + ")"
					}
				}
				reach = "через знакомых: " + strings.Join(steps, " → ")
			}
		}
		line := "- " + p.Name
		if len(about) > 0 {
			line += ": " + strings.Join(about, "; ")
		}
		lines[i] = line + " [" + reach + "]"
	}
	return prompt.Fence("people", strings.Join(lines, "\n")), nil
}

func describeThoughts(ctx context.Context, db *pgxpool.Pool, userID string, vec []float32) (string, error) {
	thoughts, err := store.ThoughtsNear(ctx, db, userID, vec, thoughtsLimit, 0.3)
	if err != nil || len(thoughts) == 0 {
		return "", err
	}
	lines := make([]string, len(thoughts))
	for i, t := range thoughts {
		lines[i] = "- " + t.Title + ": " + t.Body
		if t.UserTake != "" {
			lines[i] += " (мнение пользователя: " + t.UserTake + ")"
		}
	}
	return prompt.Fence("thoughts", strings.Join(lines, "\n")), nil
}

type topicRef struct{ letter, title string }

func describeTopics(ctx context.Context, db *pgxpool.Pool, userID string, vec []float32) (string, []topicRef, error) {
	near, err := store.FindSimilarTopics(ctx, db, userID, vec, topicsLimit, 0.35)
	if err != nil {
		return "", nil, err
	}
	var blocks []string
	var refs []topicRef
	for _, t := range near {
		if t.Body == "" {
			continue
		}
		letter := "T" + strconv.Itoa(len(refs)+1)
		refs = append(refs, topicRef{letter, t.Title})
		blocks = append(blocks, prompt.Fence("topic", cut(t.Body, topicChars), [2]string{"letter", letter}, [2]string{"title", t.Title}))
	}
	if len(blocks) == 0 {
		return "", nil, nil
	}
	return "<topics>\n" + strings.Join(blocks, "\n\n") + "\n</topics>", refs, nil
}

// Format is the answer as plain Telegram text (no parse mode, nothing to escape).
func Format(a Answer) string {
	parts := []string{a.Text}
	if len(a.Topics) > 0 {
		quoted := make([]string, len(a.Topics))
		for i, t := range a.Topics {
			quoted[i] = "«" + t + "»"
		}
		parts = append(parts, "Из тем: "+strings.Join(quoted, ", "))
	}
	if len(a.Citations) > 0 {
		lines := make([]string, len(a.Citations))
		for i, c := range a.Citations {
			lines[i] = fmt.Sprintf("[%d] %s", c.N, c.Title)
			if c.URL != "" {
				lines[i] += " — " + c.URL
			}
		}
		parts = append(parts, "Источники:\n"+strings.Join(lines, "\n"))
	}
	return strings.Join(parts, "\n\n")
}

func cut(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

// SearchIDs runs the same hybrid search the agent uses and returns the record ids in rank
// order, for the weekly search check.
func SearchIDs(ctx context.Context, db *pgxpool.Pool, p ai.Provider, userID, q string) ([]string, error) {
	vecs, err := p.Embed(ctx, ai.Call{Purpose: "eval_query", UserID: userID}, []string{q})
	if err != nil {
		return nil, err
	}
	var vec []float32
	if len(vecs) == 1 {
		vec = vecs[0]
	}
	results, err := search(ctx, db, userID, vec, q)
	if err != nil {
		return nil, err
	}
	ids := make([]string, len(results))
	for i, r := range results {
		ids[i] = r.item.ID
	}
	return ids, nil
}
