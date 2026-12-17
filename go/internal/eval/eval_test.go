package eval

import (
	"context"
	"strings"
	"testing"

	"github.com/chollak/recall/go/internal/ai"
)

func TestRankAndSummarize(t *testing.T) {
	if Rank([]string{"a", "b"}, "b") != 2 || Rank([]string{"a"}, "x") != 0 {
		t.Error("rank")
	}
	s := Summarize([]int{1, 3, 0, 6})
	if s.Questions != 4 || s.HitAt1 != 0.25 || s.HitAt5 != 0.5 || s.MRR != (1+1.0/3+1.0/6)/4 {
		t.Errorf("score %+v", s)
	}
	if Summarize(nil) != (Score{}) {
		t.Error("empty")
	}
}

func TestQuestion(t *testing.T) {
	f := ai.NewFake().RespondWith("eval_question", map[string]any{"question": "  как удержать новых пользователей?  "})
	q, err := Question(context.Background(), f, "u", "Онбординг", "Первая неделя важнее фич")
	if err != nil || q != "как удержать новых пользователей?" {
		t.Fatalf("%q %v", q, err)
	}
	if !strings.Contains(f.Calls[0].Input, "<record") {
		t.Errorf("record must be fenced: %s", f.Calls[0].Input)
	}
	f = ai.NewFake().RespondWith("eval_question", map[string]any{"question": " "})
	if _, err := Question(context.Background(), f, "u", "t", "s"); err == nil {
		t.Error("empty question accepted")
	}
}
