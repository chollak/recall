// Package ai is the one way the Go backend talks to OpenAI. Every call records its cost in
// ai_calls, and tests use Fake instead of the network.
package ai

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
)

// Tier picks the model: Fast tags and summarises every record, Smart answers questions.
type Tier string

const (
	Fast  Tier = "fast"
	Smart Tier = "smart"
)

// Models must match packages/ai/src/types.ts while both backends run.
var Models = map[Tier]string{Fast: "gpt-6-luna", Smart: "gpt-6.2-sol"}

const (
	EmbeddingModel      = "text-embedding-3-small"
	EmbeddingDimensions = 1536
)

// Call says who the request is for and why; it lands in ai_calls.
type Call struct {
	Purpose string
	UserID  string
}

// ObjectRequest asks for JSON that matches Schema (a JSON Schema object, strict mode).
type ObjectRequest struct {
	Call
	Tier      Tier
	System    string
	Prompt    string
	Schema    json.RawMessage
	MaxTokens int
}

// Provider is implemented by OpenAI and Fake.
type Provider interface {
	// GenerateObject fills out (a pointer) from the model's JSON answer.
	GenerateObject(ctx context.Context, req ObjectRequest, out any) error
	// Embed returns one vector per text, in input order.
	Embed(ctx context.Context, call Call, texts []string) ([][]float32, error)
	// Transcribe turns a voice message into text.
	Transcribe(ctx context.Context, call Call, audio Audio) (string, error)
	// Step runs one turn of a tool-calling conversation.
	Step(ctx context.Context, req StepRequest) (StepReply, error)
}

// ErrRefused is returned when the model refuses or a content filter stops the answer.
var ErrRefused = errors.New("ai: model refused")

// ErrOutput is returned when the answer is cut off or is not the requested JSON.
var ErrOutput = errors.New("ai: bad output")

// Price is USD per 1M tokens; keep in step with packages/ai/src/pricing.ts.
var prices = map[string][2]float64{
	"gpt-6-luna":             {0.1, 0.5},
	"gpt-6.2-sol":            {2, 10},
	"text-embedding-3-small": {0.02, 0},
}

// CostUSD of one call; responses name dated snapshots, so the longest known prefix wins.
// Unknown models cost 0 so a missing price never fails a request.
func CostUSD(model string, tokensIn, tokensOut int) float64 {
	best := ""
	for k := range prices {
		if (model == k || strings.HasPrefix(model, k+"-")) && len(k) > len(best) {
			best = k
		}
	}
	if best == "" {
		return 0
	}
	p := prices[best]
	return (float64(tokensIn)*p[0] + float64(tokensOut)*p[1]) / 1_000_000
}
