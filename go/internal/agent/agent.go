// Package agent runs a tool-calling conversation for one request. The safety rules live
// here in code, not in the prompt: every tool declares its effect, and once outside text
// (a saved web page, a forwarded post) has entered the conversation, tools with an
// external effect are refused until the owner confirms (the "rule of two": untrusted
// input and an outward action never meet without a person in between).
package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/prompt"
)

// Effect is what a tool changes.
type Effect int

const (
	// Read only looks at the person's base.
	Read Effect = iota
	// Internal changes the person's own base (a note, a reminder); it shows in the reply.
	Internal
	// External reaches outside Recall (a message, a calendar invite).
	External
)

// Tool is one capability the model may use.
type Tool struct {
	Name        string
	Description string
	Params      json.RawMessage // strict JSON Schema object
	Effect      Effect
	// Untrusted: the output carries outside text, so it is fenced as data and taints the run.
	Untrusted bool
	Run       func(ctx context.Context, args json.RawMessage) (string, error)
}

// Agent holds the model, the instructions and the tools for one kind of request.
type Agent struct {
	AI       ai.Provider
	System   string
	Tools    []Tool
	MaxSteps int // model turns; 0 means 5
	Log      *slog.Logger
}

// Result is the final answer and what the run did.
type Result struct {
	Text string
	// Used names the tools that ran, in order.
	Used []string
	// Blocked names external tools refused by the rule of two; the bot asks the owner.
	Blocked []string
}

// ErrTooManySteps is returned when the model keeps calling tools past MaxSteps.
var ErrTooManySteps = errors.New("agent: too many steps")

// Run answers one request.
func (a *Agent) Run(ctx context.Context, call ai.Call, request string) (Result, error) {
	byName := map[string]Tool{}
	specs := make([]ai.Tool, len(a.Tools))
	for i, t := range a.Tools {
		byName[t.Name] = t
		specs[i] = ai.Tool{Name: t.Name, Description: t.Description, Parameters: t.Params}
	}
	steps := a.MaxSteps
	if steps == 0 {
		steps = 5
	}
	input := []json.RawMessage{ai.UserMessage(request)}
	var res Result
	tainted := false
	for range steps {
		reply, err := a.AI.Step(ctx, ai.StepRequest{Call: call, Tier: ai.Smart, System: a.System, Input: input, Tools: specs})
		if err != nil {
			return res, err
		}
		if len(reply.Calls) == 0 {
			res.Text = strings.TrimSpace(reply.Text)
			if res.Text == "" {
				return res, fmt.Errorf("%w: empty answer", ai.ErrOutput)
			}
			return res, nil
		}
		input = append(input, reply.Items...)
		for _, c := range reply.Calls {
			out := a.runTool(ctx, byName, c, tainted, &res)
			if t, ok := byName[c.Name]; ok && t.Untrusted {
				tainted = true
			}
			input = append(input, ai.ToolOutput(c.ID, out))
		}
	}
	return res, ErrTooManySteps
}

// runTool returns what the model sees; tool failures are reported to the model, not raised,
// so it can try another way or say it could not.
func (a *Agent) runTool(ctx context.Context, tools map[string]Tool, c ai.ToolCall, tainted bool, res *Result) string {
	t, ok := tools[c.Name]
	if !ok {
		return "error: no such tool"
	}
	if t.Effect == External && tainted {
		res.Blocked = append(res.Blocked, t.Name)
		return "refused: this conversation contains outside text, so actions outside Recall need the owner's confirmation. Tell the owner what you wanted to do."
	}
	if !json.Valid([]byte(c.Arguments)) {
		return "error: arguments are not JSON"
	}
	res.Used = append(res.Used, t.Name)
	out, err := t.Run(ctx, json.RawMessage(c.Arguments))
	if err != nil {
		if a.Log != nil {
			a.Log.ErrorContext(ctx, "agent tool failed", "tool", t.Name, "err", err)
		}
		return "error: the tool failed"
	}
	if t.Untrusted {
		return prompt.Fence("tool_result", out, [2]string{"tool", t.Name})
	}
	return out
}
