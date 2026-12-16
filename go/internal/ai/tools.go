package ai

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

// Tool is a function the model may call. Parameters is a strict JSON Schema object.
type Tool struct {
	Name        string
	Description string
	Parameters  json.RawMessage
}

// ToolCall is one function call the model asked for; Arguments is JSON text.
type ToolCall struct {
	ID        string
	Name      string
	Arguments string
}

// StepRequest is one turn of a tool-calling conversation. Input holds Responses API input
// items: start with UserMessage, then append each reply's Items and a ToolOutput per call.
type StepRequest struct {
	Call
	Tier      Tier
	System    string
	Input     []json.RawMessage
	Tools     []Tool
	MaxTokens int
}

// StepReply is either a final Text or Calls to run; Items go back into the next Input.
type StepReply struct {
	Text  string
	Calls []ToolCall
	Items []json.RawMessage
}

// UserMessage is the input item for what the person wrote.
func UserMessage(text string) json.RawMessage {
	data, _ := json.Marshal(map[string]string{"role": "user", "content": text})
	return data
}

// ToolOutput is the input item that answers one tool call.
func ToolOutput(callID, output string) json.RawMessage {
	data, _ := json.Marshal(map[string]string{"type": "function_call_output", "call_id": callID, "output": output})
	return data
}

type stepItem struct {
	Type      string `json:"type"`
	CallID    string `json:"call_id"`
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
	Content   []struct {
		Type    string `json:"type"`
		Text    string `json:"text"`
		Refusal string `json:"refusal"`
	} `json:"content"`
}

// Step runs one Responses call with function tools. Nothing is stored on OpenAI's side, so
// reasoning comes back encrypted and must be passed along with the other Items.
func (o *OpenAI) Step(ctx context.Context, req StepRequest) (StepReply, error) {
	maxTokens := req.MaxTokens
	if maxTokens == 0 {
		maxTokens = 8_000
	}
	tools := make([]map[string]any, len(req.Tools))
	for i, t := range req.Tools {
		tools[i] = map[string]any{
			"type": "function", "name": t.Name, "description": t.Description,
			"parameters": t.Parameters, "strict": true,
		}
	}
	body := map[string]any{
		"model":             Models[req.Tier],
		"instructions":      req.System,
		"input":             req.Input,
		"tools":             tools,
		"max_output_tokens": maxTokens,
		"reasoning":         map[string]string{"effort": effort[req.Tier]},
		"store":             false,
		"include":           []string{"reasoning.encrypted_content"},
	}
	started := time.Now()
	var reply struct {
		Model             string            `json:"model"`
		Status            string            `json:"status"`
		Output            []json.RawMessage `json:"output"`
		IncompleteDetails *struct {
			Reason string `json:"reason"`
		} `json:"incomplete_details"`
		Usage struct {
			InputTokens  int `json:"input_tokens"`
			OutputTokens int `json:"output_tokens"`
		} `json:"usage"`
	}
	if err := o.post(ctx, "/responses", body, &reply); err != nil {
		return StepReply{}, err
	}
	model := reply.Model
	if model == "" {
		model = Models[req.Tier]
	}
	o.record(ctx, req.Call, model, reply.Usage.InputTokens, reply.Usage.OutputTokens, started)
	if reply.Status == "incomplete" {
		reason := "unknown"
		if reply.IncompleteDetails != nil {
			reason = reply.IncompleteDetails.Reason
		}
		if reason == "content_filter" {
			return StepReply{}, fmt.Errorf("%w: content_filter", ErrRefused)
		}
		return StepReply{}, fmt.Errorf("%w: response incomplete (reason=%s)", ErrOutput, reason)
	}
	out := StepReply{Items: reply.Output}
	for _, raw := range reply.Output {
		var item stepItem
		if err := json.Unmarshal(raw, &item); err != nil {
			return StepReply{}, fmt.Errorf("%w: %v", ErrOutput, err)
		}
		switch item.Type {
		case "function_call":
			out.Calls = append(out.Calls, ToolCall{ID: item.CallID, Name: item.Name, Arguments: item.Arguments})
		case "message":
			for _, c := range item.Content {
				if c.Type == "refusal" {
					return StepReply{}, fmt.Errorf("%w: %s", ErrRefused, c.Refusal)
				}
				if c.Type == "output_text" {
					out.Text += c.Text
				}
			}
		}
	}
	if out.Text == "" && len(out.Calls) == 0 {
		return StepReply{}, fmt.Errorf("%w: neither text nor tool calls", ErrOutput)
	}
	return out, nil
}

// ScriptSteps queues replies for Step calls with this purpose, answered in order.
func (f *Fake) ScriptSteps(purpose string, replies ...StepReply) *Fake {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.steps == nil {
		f.steps = map[string][]StepReply{}
	}
	f.steps[purpose] = append(f.steps[purpose], replies...)
	return f
}

// Step returns the next scripted reply; a reply's Calls become function_call Items.
func (f *Fake) Step(_ context.Context, req StepRequest) (StepReply, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	items := make([]string, len(req.Input))
	for i, in := range req.Input {
		items[i] = string(in)
	}
	f.Calls = append(f.Calls, FakeCall{"step", req.Purpose, req.UserID, strings.Join(items, "\n")})
	queue := f.steps[req.Purpose]
	if len(queue) == 0 {
		return StepReply{}, fmt.Errorf("fake ai: no step left for purpose %q", req.Purpose)
	}
	reply := queue[0]
	f.steps[req.Purpose] = queue[1:]
	reply.Items = nil
	for _, c := range reply.Calls {
		item, _ := json.Marshal(map[string]string{"type": "function_call", "call_id": c.ID, "name": c.Name, "arguments": c.Arguments})
		reply.Items = append(reply.Items, item)
	}
	return reply, nil
}
