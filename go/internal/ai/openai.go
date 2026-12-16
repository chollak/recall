package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"
)

// Usage is what one call cost; the recorder stores it in ai_calls.
type Usage struct {
	UserID    string
	Purpose   string
	Model     string
	TokensIn  int
	TokensOut int
	CostUSD   float64
	LatencyMs int
}

// Recorder saves the cost of a call; a failing recorder never fails the call.
type Recorder func(ctx context.Context, u Usage) error

// OpenAI calls the Responses and Embeddings APIs over plain HTTP.
type OpenAI struct {
	Key      string
	BaseURL  string // https://api.openai.com/v1 unless a test server is used
	HTTP     *http.Client
	Record   Recorder
	OnRecord func(error) // told about recorder failures
}

// NewOpenAI returns a client with sane timeouts.
func NewOpenAI(key string, record Recorder, onRecord func(error)) *OpenAI {
	return &OpenAI{
		Key:      key,
		BaseURL:  "https://api.openai.com/v1",
		HTTP:     &http.Client{Timeout: 120 * time.Second},
		Record:   record,
		OnRecord: onRecord,
	}
}

// Reasoning effort per tier: tagging is simple, answers over the base need more thought.
var effort = map[Tier]string{Fast: "low", Smart: "medium"}

type responsesReply struct {
	Model             string `json:"model"`
	Status            string `json:"status"`
	IncompleteDetails *struct {
		Reason string `json:"reason"`
	} `json:"incomplete_details"`
	Output []struct {
		Type    string `json:"type"`
		Content []struct {
			Type    string `json:"type"`
			Text    string `json:"text"`
			Refusal string `json:"refusal"`
		} `json:"content"`
	} `json:"output"`
	Usage struct {
		InputTokens  int `json:"input_tokens"`
		OutputTokens int `json:"output_tokens"`
	} `json:"usage"`
}

// GenerateObject runs one Responses call with a strict JSON schema and decodes the answer.
func (o *OpenAI) GenerateObject(ctx context.Context, req ObjectRequest, out any) error {
	maxTokens := req.MaxTokens
	if maxTokens == 0 {
		maxTokens = 16_000
	}
	body := map[string]any{
		"model":             Models[req.Tier],
		"instructions":      req.System,
		"input":             req.Prompt,
		"max_output_tokens": maxTokens,
		"reasoning":         map[string]string{"effort": effort[req.Tier]},
		// Nothing is kept on OpenAI's side: every call is self-contained.
		"store": false,
		"text": map[string]any{"format": map[string]any{
			"type": "json_schema", "name": "output", "strict": true, "schema": req.Schema,
		}},
	}
	started := time.Now()
	var reply responsesReply
	if err := o.post(ctx, "/responses", body, &reply); err != nil {
		return err
	}
	model := reply.Model
	if model == "" {
		model = Models[req.Tier]
	}
	o.record(ctx, req.Call, model, reply.Usage.InputTokens, reply.Usage.OutputTokens, started)
	text := ""
	for _, item := range reply.Output {
		for _, c := range item.Content {
			if c.Type == "refusal" {
				return fmt.Errorf("%w: %s", ErrRefused, c.Refusal)
			}
			if c.Type == "output_text" {
				text += c.Text
			}
		}
	}
	if reply.Status == "incomplete" {
		reason := "unknown"
		if reply.IncompleteDetails != nil {
			reason = reply.IncompleteDetails.Reason
		}
		if reason == "content_filter" {
			return fmt.Errorf("%w: content_filter", ErrRefused)
		}
		return fmt.Errorf("%w: response incomplete (reason=%s)", ErrOutput, reason)
	}
	if err := json.Unmarshal([]byte(text), out); err != nil {
		return fmt.Errorf("%w: %v", ErrOutput, err)
	}
	return nil
}

// Embed returns one vector per text.
func (o *OpenAI) Embed(ctx context.Context, call Call, texts []string) ([][]float32, error) {
	if len(texts) == 0 {
		return nil, nil
	}
	started := time.Now()
	var reply struct {
		Data []struct {
			Index     int       `json:"index"`
			Embedding []float32 `json:"embedding"`
		} `json:"data"`
		Usage struct {
			PromptTokens int `json:"prompt_tokens"`
		} `json:"usage"`
	}
	body := map[string]any{"model": EmbeddingModel, "input": texts, "dimensions": EmbeddingDimensions}
	if err := o.post(ctx, "/embeddings", body, &reply); err != nil {
		return nil, err
	}
	o.record(ctx, call, EmbeddingModel, reply.Usage.PromptTokens, 0, started)
	out := make([][]float32, len(texts))
	for _, d := range reply.Data {
		if d.Index < 0 || d.Index >= len(out) {
			return nil, fmt.Errorf("%w: embedding index %d out of range", ErrOutput, d.Index)
		}
		out[d.Index] = d.Embedding
	}
	return out, nil
}

func (o *OpenAI) post(ctx context.Context, path string, body, out any) error {
	payload, err := json.Marshal(body)
	if err != nil {
		return fmt.Errorf("encode %s request: %w", path, err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, o.BaseURL+path, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+o.Key)
	req.Header.Set("Content-Type", "application/json")
	res, err := o.HTTP.Do(req)
	if err != nil {
		return fmt.Errorf("openai %s: %w", path, err)
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 32<<20))
	if err != nil {
		return fmt.Errorf("openai %s: read body: %w", path, err)
	}
	if res.StatusCode >= 300 {
		return fmt.Errorf("openai %s: HTTP %d: %.300s", path, res.StatusCode, data)
	}
	if err := json.Unmarshal(data, out); err != nil {
		return fmt.Errorf("openai %s: decode: %w", path, err)
	}
	return nil
}

func (o *OpenAI) record(ctx context.Context, call Call, model string, in, out int, started time.Time) {
	if o.Record == nil {
		return
	}
	err := o.Record(ctx, Usage{
		UserID: call.UserID, Purpose: call.Purpose, Model: model,
		TokensIn: in, TokensOut: out, CostUSD: CostUSD(model, in, out),
		LatencyMs: int(time.Since(started).Milliseconds()),
	})
	if err != nil && o.OnRecord != nil {
		o.OnRecord(err)
	}
}
