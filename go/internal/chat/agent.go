package chat

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/chollak/recall/go/internal/agent"
	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/prompt"
	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

const remindersLimit = 15

var queryParams = json.RawMessage(`{"type":"object","additionalProperties":false,"required":["query"],
"properties":{"query":{"type":"string","description":"что искать, своими словами"}}}`)

var noParams = json.RawMessage(`{"type":"object","properties":{},"required":[],"additionalProperties":false}`)

const agentSystem = `Ты — секретарь пользователя в Telegram и отвечаешь на его вопросы по его личной базе: сохранённые записи, мысли, страницы тем, люди и напоминания.
- Сначала найди нужное инструментами, потом отвечай. Можно вызвать несколько инструментов.
- Отвечай только по найденному. Если ничего не нашлось, так и скажи одной фразой.
- После утверждения из записи ставь её номер в квадратных скобках: [1], [2].
- Коротко, по-русски, простым текстом без Markdown. Даты и время — в часовом поясе пользователя.
- ` + prompt.DataRule + `
- ` + prompt.ProfileRule

type question struct {
	Query string `json:"query"`
}

// asker keeps what one agent run has found, so citations keep one numbering.
type asker struct {
	db      *pgxpool.Pool
	ai      ai.Provider
	userID  string
	now     time.Time
	sources []Citation
}

// AskAgent answers a question in plain words with the agent: it picks the tools itself.
func AskAgent(ctx context.Context, db *pgxpool.Pool, p ai.Provider, log *slog.Logger, userID, q string, now time.Time) (Answer, error) {
	profile, err := store.GetProfile(ctx, db, userID)
	if err != nil {
		return Answer{}, err
	}
	s := &asker{db: db, ai: p, userID: userID, now: now}
	a := &agent.Agent{AI: p, System: prompt.Join(agentSystem, prompt.ProfileBlock(profile)), Tools: s.tools(), Log: log}
	res, err := a.Run(ctx, ai.Call{Purpose: "chat_agent", UserID: userID}, strings.TrimSpace(q))
	if err != nil {
		return Answer{}, err
	}
	used := map[int]bool{}
	for _, m := range citeRef.FindAllStringSubmatch(res.Text, -1) {
		n, _ := strconv.Atoi(m[1])
		used[n] = true
	}
	ans := Answer{Text: StripMarkdown(res.Text)}
	for _, c := range s.sources {
		if used[c.N] {
			ans.Citations = append(ans.Citations, c)
		} else {
			ans.Related = append(ans.Related, c)
		}
	}
	return ans, nil
}

// Tools are the read-only tools over the user's base, for other agents (the MCP server).
func Tools(db *pgxpool.Pool, p ai.Provider, userID string, now time.Time) []agent.Tool {
	return (&asker{db: db, ai: p, userID: userID, now: now}).tools()
}

func (s *asker) tools() []agent.Tool {
	return []agent.Tool{
		{Name: "search_notes", Effect: agent.Read, Untrusted: true, Params: queryParams,
			Description: "Поиск по сохранённым записям (ссылки, заметки, голосовые) по смыслу и по словам. Возвращает пронумерованные фрагменты.",
			Run:         s.searchNotes},
		{Name: "topic_pages", Effect: agent.Read, Untrusted: true, Params: queryParams,
			Description: "Страницы тем, которые Recall ведёт сам: сводка всего, что известно по теме.",
			Run: s.withVector(func(ctx context.Context, v []float32) (string, error) {
				t, _, err := describeTopics(ctx, s.db, s.userID, v)
				return t, err
			})},
		{Name: "thoughts", Effect: agent.Read, Untrusted: true, Params: queryParams,
			Description: "Мысли пользователя, выделенные из записей, и его мнение о них.",
			Run: s.withVector(func(ctx context.Context, v []float32) (string, error) {
				return describeThoughts(ctx, s.db, s.userID, v)
			})},
		{Name: "people", Effect: agent.Read, Untrusted: true, Params: noParams,
			Description: "Люди из контактов и записей: кто чем занимается и через кого с ними связаться.",
			Run: func(ctx context.Context, _ json.RawMessage) (string, error) {
				return describePeople(ctx, s.db, s.userID)
			}},
		{Name: "reminders", Effect: agent.Read, Untrusted: true, Params: noParams,
			Description: "Ближайшие напоминания пользователя.",
			Run:         s.reminders},
	}
}

func (s *asker) embed(ctx context.Context, q string) ([]float32, error) {
	vecs, err := s.ai.Embed(ctx, ai.Call{Purpose: "embed_query", UserID: s.userID}, []string{q})
	if err != nil || len(vecs) != 1 {
		return nil, err
	}
	return vecs[0], nil
}

func (s *asker) withVector(run func(context.Context, []float32) (string, error)) func(context.Context, json.RawMessage) (string, error) {
	return func(ctx context.Context, args json.RawMessage) (string, error) {
		var in question
		if err := json.Unmarshal(args, &in); err != nil {
			return "", fmt.Errorf("arguments: %w", err)
		}
		v, err := s.embed(ctx, in.Query)
		if err != nil || v == nil {
			return "", err
		}
		out, err := run(ctx, v)
		if err == nil && out == "" {
			out = "ничего не найдено"
		}
		return out, err
	}
}

func (s *asker) searchNotes(ctx context.Context, args json.RawMessage) (string, error) {
	var in question
	if err := json.Unmarshal(args, &in); err != nil {
		return "", fmt.Errorf("arguments: %w", err)
	}
	v, err := s.embed(ctx, in.Query)
	if err != nil {
		return "", err
	}
	results, err := search(ctx, s.db, s.userID, v, in.Query)
	if err != nil {
		return "", err
	}
	var blocks []string
	for _, r := range results {
		n := s.cite(r)
		lines := []string{fmt.Sprintf("[%d] %s", n.N, n.Title)}
		if r.item.Summary != "" {
			lines = append(lines, "Кратко: "+r.item.Summary)
		}
		lines = append(lines, "Фрагмент: "+cut(r.snippet, snippetChars))
		blocks = append(blocks, strings.Join(lines, "\n"))
	}
	if len(blocks) == 0 {
		return "ничего не найдено", nil
	}
	return strings.Join(blocks, "\n\n"), nil
}

// cite numbers a found record once per run, so a second search keeps the first numbers.
func (s *asker) cite(r found) Citation {
	for _, c := range s.sources {
		if c.ItemID == r.item.ID {
			return c
		}
	}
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
	c := Citation{N: len(s.sources) + 1, ItemID: r.item.ID, Title: title, URL: r.item.SourceURL, Quote: QuoteOf(quote)}
	s.sources = append(s.sources, c)
	return c
}

func (s *asker) reminders(ctx context.Context, _ json.RawMessage) (string, error) {
	list, tz, err := store.UpcomingReminders(ctx, s.db, s.userID, remindersLimit)
	if err != nil {
		return "", err
	}
	loc, err := time.LoadLocation(tz)
	if err != nil {
		loc = time.UTC
	}
	lines := []string{"Сейчас: " + s.now.In(loc).Format("2006-01-02 15:04 MST")}
	if len(list) == 0 {
		return lines[0] + "\nНапоминаний нет.", nil
	}
	for _, r := range list {
		lines = append(lines, "- "+r.At.In(loc).Format("2006-01-02 15:04")+": "+r.Title)
	}
	return strings.Join(lines, "\n"), nil
}
