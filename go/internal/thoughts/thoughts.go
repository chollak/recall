// Package thoughts pulls 1–3 thoughts out of a ready record and links them to the person's
// older thoughts. It mirrors packages/core/src/thoughts.ts and the messages of
// apps/worker/src/extract-thoughts.ts.
package thoughts

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/prompt"
	"github.com/chollak/recall/go/internal/telegram"
)

// MaxThoughts one record may give; more turns into noise.
const MaxThoughts = 3

// maxInputChars: long articles are cut; the start of a text carries most of its ideas.
const maxInputChars = 14000

// Relations the model may name, besides "duplicate" (which drops the thought).
var Relations = []string{"develops", "contradicts", "example", "similar"}

// RelationLabel is how a link reads in a message.
var RelationLabel = map[string]string{
	"develops":    "развивает",
	"contradicts": "спорит с",
	"example":     "пример к",
	"similar":     "перекликается с",
}

// Known is one of the person's older thoughts shown to the model, numbered from 1.
type Known struct {
	ID, Title, Body string
}

// Link points from an extracted thought to a known one.
type Link struct {
	ThoughtID, Relation string
}

// Thought is one cleaned-up answer.
type Thought struct {
	Title, Body string
	Quote       string // "" without one
	Links       []Link
}

// Input is one record.
type Input struct {
	UserID, Title, Text, Profile string
	// Own: the person's own note or voice, which gives one thought in their voice.
	Own   bool
	Known []Known
}

var system = fmt.Sprintf(`Ты помогаешь человеку вести личную базу мыслей (как Zettelkasten).
Из записи вытащи от 0 до %d самых ценных мыслей. Каждая мысль:
- title: одна идея, сформулированная как утверждение, до 90 символов, например «Онбординг важнее новых фич в первую неделю». Не тема («Про онбординг»), а вывод;
- body: 1–3 коротких предложения: суть и почему это важно или как применить. Понятно без исходника, без «автор считает», «в статье»;
- quote: короткая точная цитата из записи, которая подтверждает мысль, или null;
- links: если мысль связана с уже известными мыслями человека (список ниже, по номерам), укажи номер и связь: develops (развивает), contradicts (спорит), example (пример к ней), similar (о том же), duplicate (та же мысль другими словами). Только явные связи, иначе пустой список.
Правила:
- пиши по-русски, даже если запись на другом языке;
- лучше меньше, но сильнее: банальности, новости без вывода, рекламу и общие слова не бери;
- для задач, списков покупок, напоминаний и заметок о встречах верни пустой список;
- если это собственная заметка человека, верни одну мысль, сохрани его голос и смысл, ничего не добавляй;
- не повторяй мысль, которая уже есть в списке известных: для неё ставь duplicate.
%s Формулируй мысль так, чтобы она была полезна именно этому человеку.
%s`, MaxThoughts, prompt.ProfileRule, prompt.DataRule)

var schema = json.RawMessage(`{"type":"object","additionalProperties":false,"required":["thoughts"],
"properties":{"thoughts":{"type":"array","items":{"type":"object","additionalProperties":false,
"required":["title","body","quote","links"],"properties":{
"title":{"type":"string"},"body":{"type":"string"},"quote":{"type":["string","null"]},
"links":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["ref","relation"],
  "properties":{"ref":{"type":"integer"},"relation":{"type":"string","enum":["develops","contradicts","example","similar","duplicate"]}}}}}}}}}`)

type raw struct {
	Thoughts []struct {
		Title string  `json:"title"`
		Body  string  `json:"body"`
		Quote *string `json:"quote"`
		Links []struct {
			Ref      int    `json:"ref"`
			Relation string `json:"relation"`
		} `json:"links"`
	} `json:"thoughts"`
}

// Extract proposes the record's thoughts and their links to thoughts the person has.
func Extract(ctx context.Context, p ai.Provider, in Input) ([]Thought, error) {
	known := in.Known
	if len(known) > 20 {
		known = known[:20]
	}
	kind := "Это материал, который человек сохранил."
	if in.Own {
		kind = "Это собственная заметка человека."
	}
	title := ""
	if in.Title != "" {
		title = "Заголовок: " + in.Title
	}
	list := "Известных мыслей по теме пока нет."
	if len(known) > 0 {
		lines := make([]string, len(known))
		for i, k := range known {
			lines[i] = fmt.Sprintf("%d. %s — %s", i+1, k.Title, k.Body)
		}
		list = "Известные мысли человека:\n" + prompt.Neutralize(strings.Join(lines, "\n"))
	}
	text := in.Text
	if utf8.RuneCountInString(text) > maxInputChars {
		text = string([]rune(text)[:maxInputChars])
	}
	var r raw
	err := p.GenerateObject(ctx, ai.ObjectRequest{
		Call: ai.Call{Purpose: "extract_thoughts", UserID: in.UserID}, Tier: ai.Fast,
		System: system, Prompt: prompt.Join(prompt.ProfileBlock(in.Profile), kind, title, list, prompt.Fence("record", text)),
		Schema: schema, MaxTokens: 2000,
	}, &r)
	if err != nil {
		return nil, err
	}
	limit := MaxThoughts
	if in.Own {
		limit = 1
	}
	var out []Thought
	for _, t := range r.Thoughts {
		if len(out) == limit {
			break
		}
		title, body := strings.TrimSpace(t.Title), strings.TrimSpace(t.Body)
		if title == "" || body == "" {
			continue
		}
		duplicate := false
		var links []Link
		seen := map[string]int{}
		for _, l := range t.Links {
			if l.Ref < 1 || l.Ref > len(known) {
				continue
			}
			target := known[l.Ref-1].ID
			if l.Relation == "duplicate" {
				duplicate = true
				break
			}
			if _, ok := RelationLabel[l.Relation]; !ok {
				continue
			}
			// A later link to the same thought replaces the earlier one, as in Node.
			if i, ok := seen[target]; ok {
				links[i].Relation = l.Relation
				continue
			}
			seen[target] = len(links)
			links = append(links, Link{ThoughtID: target, Relation: l.Relation})
		}
		if duplicate {
			continue
		}
		q := ""
		if t.Quote != nil {
			q = cut(strings.TrimSpace(*t.Quote), 500)
		}
		out = append(out, Thought{Title: cut(title, 200), Body: cut(body, 900), Quote: q, Links: links})
	}
	return out, nil
}

// EmbeddingInput is the text that represents a thought in embeddings.
func EmbeddingInput(title, body string) string { return title + "\n" + body }

// Message is the Telegram text offering a thought, with up to two links to older ones.
func Message(title, body string, links []NamedLink) string {
	lines := []string{"💡 " + title, "", body}
	for i, l := range links {
		if i == 2 {
			break
		}
		lines = append(lines, "", fmt.Sprintf("↔ %s вашей мыслью «%s»", RelationLabel[l.Relation], l.Title))
	}
	return strings.Join(lines, "\n")
}

// NamedLink is a link with the linked thought's title, for messages.
type NamedLink struct {
	Relation, Title string
}

// Buttons are keep / skip / my take; the bot handles th:<action>:<thought id>.
func Buttons(thoughtID string) [][]telegram.Button {
	return [][]telegram.Button{{
		{Text: "✓ Беру", Data: "th:keep:" + thoughtID},
		{Text: "✕ Мимо", Data: "th:skip:" + thoughtID},
		{Text: "💬 Моё мнение", Data: "th:take:" + thoughtID},
	}}
}

func cut(s string, max int) string {
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	return string([]rune(s)[:max])
}
