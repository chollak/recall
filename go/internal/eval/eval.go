// Package eval checks search quality on the person's own base: a fixed set of questions,
// each written by the model from one record, and how high search ranks that record.
package eval

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/prompt"
)

// SetSize is how many questions a user's set grows to.
const SetSize = 40

// Score is one run's result.
type Score struct {
	Questions           int
	HitAt1, HitAt5, MRR float64
}

// Rank is the 1-based place of want in ids, 0 when it is missing.
func Rank(ids []string, want string) int {
	for i, id := range ids {
		if id == want {
			return i + 1
		}
	}
	return 0
}

// Summarize turns ranks into the shares found first and in the top 5, and the mean
// reciprocal rank.
func Summarize(ranks []int) Score {
	s := Score{Questions: len(ranks)}
	if len(ranks) == 0 {
		return s
	}
	for _, r := range ranks {
		if r == 1 {
			s.HitAt1++
		}
		if r >= 1 && r <= 5 {
			s.HitAt5++
		}
		if r > 0 {
			s.MRR += 1 / float64(r)
		}
	}
	n := float64(len(ranks))
	s.HitAt1, s.HitAt5, s.MRR = s.HitAt1/n, s.HitAt5/n, s.MRR/n
	return s
}

const questionSystem = `Ты помогаешь проверять поиск по личной базе знаний.
По описанию одной записи напиши вопрос, который человек мог бы задать через месяц, чтобы найти именно её.
- Спрашивай о сути, своими словами: не повторяй название записи и редкие слова из него дословно.
- Одно короткое предложение по-русски, как пишут в поиске или боту.
` + prompt.DataRule

var questionSchema = json.RawMessage(`{"type":"object","additionalProperties":false,"required":["question"],
"properties":{"question":{"type":"string"}}}`)

// Question writes a test question whose answer is the given record.
func Question(ctx context.Context, p ai.Provider, userID, title, summary string) (string, error) {
	var r struct {
		Question string `json:"question"`
	}
	if err := p.GenerateObject(ctx, ai.ObjectRequest{
		Call: ai.Call{Purpose: "eval_question", UserID: userID}, Tier: ai.Fast, System: questionSystem,
		Prompt: prompt.Fence("record", "Название: "+title+"\nКратко: "+summary), Schema: questionSchema, MaxTokens: 120,
	}, &r); err != nil {
		return "", err
	}
	q := strings.TrimSpace(r.Question)
	if q == "" {
		return "", fmt.Errorf("%w: empty question", ai.ErrOutput)
	}
	return q, nil
}
