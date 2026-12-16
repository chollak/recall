package ai

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/chollak/recall/go/internal/store"
)

func TestCostUSD(t *testing.T) {
	cases := []struct {
		model   string
		in, out int
		want    float64
	}{
		{"gpt-6-luna", 1_000_000, 1_000_000, 0.6},
		{"gpt-6-luna-2026-10-01", 1_000_000, 0, 0.1},
		{"gpt-6.2-sol", 1000, 100, 0.003},
		{"unknown", 1000, 1000, 0},
	}
	for _, c := range cases {
		if got := CostUSD(c.model, c.in, c.out); math.Abs(got-c.want) > 1e-9 {
			t.Errorf("CostUSD(%s) = %v, want %v", c.model, got, c.want)
		}
	}
}

type answer struct {
	Title string   `json:"title"`
	Tags  []string `json:"tags"`
}

func server(t *testing.T, handle func(path string, body map[string]any) (int, string)) *OpenAI {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer k" {
			t.Errorf("missing key header")
		}
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		status, reply := handle(r.URL.Path, body)
		w.WriteHeader(status)
		_, _ = w.Write([]byte(reply))
	}))
	t.Cleanup(srv.Close)
	var recorded []store.AICall
	o := NewOpenAI("k", func(_ context.Context, c store.AICall) error {
		recorded = append(recorded, c)
		return nil
	}, nil)
	o.BaseURL = srv.URL
	t.Cleanup(func() {
		for _, c := range recorded {
			if c.Purpose == "" || c.Model == "" {
				t.Errorf("bad recorded call %+v", c)
			}
		}
	})
	return o
}

func TestGenerateObjectSendsSchemaAndDecodes(t *testing.T) {
	o := server(t, func(path string, body map[string]any) (int, string) {
		if path != "/responses" || body["model"] != "gpt-6-luna" || body["store"] != false {
			t.Errorf("bad request %s %v", path, body)
		}
		format := body["text"].(map[string]any)["format"].(map[string]any)
		if format["type"] != "json_schema" || format["strict"] != true {
			t.Errorf("bad format %v", format)
		}
		return 200, `{"model":"gpt-6-luna-2026-10-01","status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"{\"title\":\"T\",\"tags\":[\"a\"]}"}]}],"usage":{"input_tokens":10,"output_tokens":5}}`
	})
	var got answer
	err := o.GenerateObject(context.Background(), ObjectRequest{
		Call: Call{Purpose: "analyze_item", UserID: "u"}, Tier: Fast, System: "s", Prompt: "p",
		Schema: json.RawMessage(`{"type":"object"}`),
	}, &got)
	if err != nil || got.Title != "T" || len(got.Tags) != 1 {
		t.Fatalf("got %+v, %v", got, err)
	}
}

func TestGenerateObjectErrors(t *testing.T) {
	cases := map[string]struct {
		status int
		reply  string
		want   error
		text   string
	}{
		"refusal":    {200, `{"output":[{"content":[{"type":"refusal","refusal":"no"}]}]}`, ErrRefused, "no"},
		"filter":     {200, `{"status":"incomplete","incomplete_details":{"reason":"content_filter"},"output":[]}`, ErrRefused, "content_filter"},
		"cut off":    {200, `{"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"},"output":[]}`, ErrOutput, "max_output_tokens"},
		"not json":   {200, `{"status":"completed","output":[{"content":[{"type":"output_text","text":"oops"}]}]}`, ErrOutput, ""},
		"http error": {429, `{"error":"slow down"}`, nil, "HTTP 429"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			o := server(t, func(string, map[string]any) (int, string) { return c.status, c.reply })
			var got answer
			err := o.GenerateObject(context.Background(), ObjectRequest{Call: Call{Purpose: "p"}, Tier: Smart}, &got)
			if err == nil || (c.want != nil && !errors.Is(err, c.want)) || !strings.Contains(err.Error(), c.text) {
				t.Fatalf("got %v", err)
			}
		})
	}
}

func TestEmbedKeepsInputOrder(t *testing.T) {
	o := server(t, func(path string, body map[string]any) (int, string) {
		if path != "/embeddings" || body["dimensions"] != float64(EmbeddingDimensions) {
			t.Errorf("bad request %v", body)
		}
		return 200, `{"data":[{"index":1,"embedding":[2]},{"index":0,"embedding":[1]}],"usage":{"prompt_tokens":3}}`
	})
	got, err := o.Embed(context.Background(), Call{Purpose: "embed"}, []string{"a", "b"})
	if err != nil || got[0][0] != 1 || got[1][0] != 2 {
		t.Fatalf("got %v, %v", got, err)
	}
}

func TestFake(t *testing.T) {
	f := NewFake().RespondWith("p", map[string]any{"title": "X", "tags": []string{}})
	var got answer
	if err := f.GenerateObject(context.Background(), ObjectRequest{Call: Call{Purpose: "p"}}, &got); err != nil || got.Title != "X" {
		t.Fatalf("got %+v %v", got, err)
	}
	if err := f.GenerateObject(context.Background(), ObjectRequest{Call: Call{Purpose: "other"}}, &got); err == nil {
		t.Fatal("expected error for unknown purpose")
	}
	v, _ := f.Embed(context.Background(), Call{}, []string{"a", "a", "b"})
	if v[0][0] != v[1][0] || v[0][0] == v[2][0] || len(v[0]) != EmbeddingDimensions {
		t.Fatal("fake embeddings must be deterministic and distinct")
	}
	if len(f.Calls) != 5 {
		t.Fatalf("calls = %d", len(f.Calls))
	}
}
