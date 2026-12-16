package ai

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
)

func TestStepSendsToolsAndParsesCalls(t *testing.T) {
	var sent map[string]any
	o := server(t, func(path string, body map[string]any) (int, string) {
		sent = body
		return http.StatusOK, `{"model":"gpt-6.2-sol","status":"completed","usage":{"input_tokens":10,"output_tokens":5},"output":[
			{"type":"reasoning","id":"rs_1","encrypted_content":"xyz"},
			{"type":"function_call","call_id":"c1","name":"search","arguments":"{\"q\":\"PHP\"}"}]}`
	})
	params := json.RawMessage(`{"type":"object","properties":{"q":{"type":"string"}},"required":["q"],"additionalProperties":false}`)
	reply, err := o.Step(context.Background(), StepRequest{
		Call: Call{Purpose: "agent", UserID: "u"}, Tier: Smart, System: "sys",
		Input: []json.RawMessage{UserMessage("кто знает PHP?")},
		Tools: []Tool{{Name: "search", Description: "find", Parameters: params}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(reply.Calls) != 1 || reply.Calls[0] != (ToolCall{ID: "c1", Name: "search", Arguments: `{"q":"PHP"}`}) {
		t.Errorf("calls %+v", reply.Calls)
	}
	if len(reply.Items) != 2 || !strings.Contains(string(reply.Items[0]), "encrypted_content") {
		t.Errorf("items must be passed back whole: %s", reply.Items)
	}
	tools := sent["tools"].([]any)
	tool := tools[0].(map[string]any)
	if tool["type"] != "function" || tool["name"] != "search" || tool["strict"] != true || sent["store"] != false {
		t.Errorf("request %v", sent)
	}
	if inc := sent["include"].([]any); inc[0] != "reasoning.encrypted_content" {
		t.Errorf("include %v", inc)
	}
	input := sent["input"].([]any)[0].(map[string]any)
	if input["role"] != "user" || input["content"] != "кто знает PHP?" {
		t.Errorf("input %v", input)
	}
}

func TestStepText(t *testing.T) {
	o := server(t, func(string, map[string]any) (int, string) {
		return http.StatusOK, `{"model":"m","status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"Готово"}]}]}`
	})
	reply, err := o.Step(context.Background(), StepRequest{Call: Call{Purpose: "agent"}, Tier: Smart})
	if err != nil || reply.Text != "Готово" || len(reply.Calls) != 0 {
		t.Fatalf("%+v %v", reply, err)
	}
	o = server(t, func(string, map[string]any) (int, string) {
		return http.StatusOK, `{"model":"m","status":"incomplete","incomplete_details":{"reason":"max_output_tokens"},"output":[]}`
	})
	if _, err := o.Step(context.Background(), StepRequest{Call: Call{Purpose: "agent"}}); !errors.Is(err, ErrOutput) {
		t.Errorf("incomplete: %v", err)
	}
}

func TestFakeSteps(t *testing.T) {
	f := NewFake().ScriptSteps("agent",
		StepReply{Calls: []ToolCall{{ID: "c1", Name: "search", Arguments: `{}`}}},
		StepReply{Text: "ответ"})
	ctx := context.Background()
	r1, err := f.Step(ctx, StepRequest{Call: Call{Purpose: "agent"}, Input: []json.RawMessage{UserMessage("q")}})
	if err != nil || len(r1.Items) != 1 || !strings.Contains(string(r1.Items[0]), `"call_id":"c1"`) {
		t.Fatalf("%+v %v", r1, err)
	}
	r2, _ := f.Step(ctx, StepRequest{Call: Call{Purpose: "agent"}, Input: []json.RawMessage{ToolOutput("c1", "[]")}})
	if r2.Text != "ответ" || !strings.Contains(f.Calls[1].Input, "function_call_output") {
		t.Errorf("%+v %+v", r2, f.Calls)
	}
	if _, err := f.Step(ctx, StepRequest{Call: Call{Purpose: "agent"}}); err == nil {
		t.Error("an empty script must fail")
	}
}
