package ai

import (
	"context"
	"encoding/json"
	"fmt"
	"hash/fnv"
	"math"
	"sync"
)

// FakeCall is one request the Fake received.
type FakeCall struct {
	Method  string
	Purpose string
	UserID  string
	Input   string
}

// Fake answers from canned JSON per purpose and makes deterministic embeddings. Tests never
// touch the network.
type Fake struct {
	mu      sync.Mutex
	answers map[string]any
	steps   map[string][]StepReply
	Calls   []FakeCall
	// Transcript is what Transcribe returns; empty means "fake transcript".
	Transcript string
}

// NewFake returns an empty Fake.
func NewFake() *Fake { return &Fake{answers: map[string]any{}} }

// RespondWith sets the answer for every GenerateObject call with this purpose.
func (f *Fake) RespondWith(purpose string, answer any) *Fake {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.answers[purpose] = answer
	return f
}

// GenerateObject decodes the canned answer for req.Purpose into out.
func (f *Fake) GenerateObject(_ context.Context, req ObjectRequest, out any) error {
	f.mu.Lock()
	f.Calls = append(f.Calls, FakeCall{"generateObject", req.Purpose, req.UserID, req.Prompt})
	answer, ok := f.answers[req.Purpose]
	f.mu.Unlock()
	if !ok {
		return fmt.Errorf("fake ai: no answer for purpose %q", req.Purpose)
	}
	data, err := json.Marshal(answer)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, out)
}

// Embed hashes each text into a unit vector: equal texts give equal vectors.
func (f *Fake) Embed(_ context.Context, call Call, texts []string) ([][]float32, error) {
	f.mu.Lock()
	for _, t := range texts {
		f.Calls = append(f.Calls, FakeCall{"embed", call.Purpose, call.UserID, t})
	}
	f.mu.Unlock()
	out := make([][]float32, len(texts))
	for i, t := range texts {
		v := make([]float32, EmbeddingDimensions)
		h := fnv.New64a()
		_, _ = h.Write([]byte(t))
		seed := h.Sum64()
		var norm float64
		for j := range v {
			seed = seed*6364136223846793005 + 1442695040888963407
			v[j] = float32(int64(seed>>33)%2000-1000) / 1000
			norm += float64(v[j] * v[j])
		}
		n := float32(math.Sqrt(norm))
		for j := range v {
			v[j] /= n
		}
		out[i] = v
	}
	return out, nil
}

var (
	_ Provider = (*Fake)(nil)
	_ Provider = (*OpenAI)(nil)
)

// Transcribe returns f.Transcript.
func (f *Fake) Transcribe(_ context.Context, call Call, audio Audio) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.Calls = append(f.Calls, FakeCall{"transcribe", call.Purpose, call.UserID, audio.Filename})
	if f.Transcript == "" {
		return "fake transcript", nil
	}
	return f.Transcript, nil
}
