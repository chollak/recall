package mcp

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/chollak/recall/go/internal/agent"
	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestMCPServer(t *testing.T) {
	db := store.TestPool(t)
	ctx := context.Background()
	var user string
	if err := db.QueryRow(ctx, `insert into users (telegram_id) values (888040) on conflict (telegram_id) do update set telegram_id = excluded.telegram_id returning id`).Scan(&user); err != nil {
		t.Fatal(err)
	}
	token, err := store.CreateAPIToken(ctx, db, user, "mcp")
	if err != nil {
		t.Fatal(err)
	}
	var seen string
	tools := func(_ *pgxpool.Pool, _ ai.Provider, userID string, _ time.Time) []agent.Tool {
		return []agent.Tool{
			{Name: "search_notes", Description: "Поиск", Params: json.RawMessage(`{"type":"object"}`),
				Run: func(_ context.Context, args json.RawMessage) (string, error) {
					seen = userID + " " + string(args)
					return "[1] Онбординг", nil
				}},
			{Name: "broken", Params: json.RawMessage(`{"type":"object"}`),
				Run: func(context.Context, json.RawMessage) (string, error) { return "", errors.New("db down") }},
		}
	}
	srv := httptest.NewServer(&Server{DB: db, AI: ai.NewFake(), Log: logx.New(io.Discard, "error", "t"), Tools: tools, Now: time.Now})
	defer srv.Close()
	rpc := func(auth, body string) (int, map[string]any) {
		t.Helper()
		req, _ := http.NewRequest(http.MethodPost, srv.URL, strings.NewReader(body))
		if auth != "" {
			req.Header.Set("Authorization", "Bearer "+auth)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var out map[string]any
		_ = json.NewDecoder(res.Body).Decode(&out)
		return res.StatusCode, out
	}

	if code, _ := rpc("", `{}`); code != http.StatusUnauthorized {
		t.Errorf("no token: %d", code)
	}
	if code, _ := rpc(store.TokenPrefix+"nope", `{}`); code != http.StatusUnauthorized {
		t.Errorf("unknown token: %d", code)
	}
	_, out := rpc(token, `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}`)
	if r, _ := out["result"].(map[string]any); r["protocolVersion"] != "2025-03-26" {
		t.Errorf("initialize: %v", out)
	}
	if code, _ := rpc(token, `{"jsonrpc":"2.0","method":"notifications/initialized"}`); code != http.StatusAccepted {
		t.Errorf("notification: %d", code)
	}
	_, out = rpc(token, `{"jsonrpc":"2.0","id":2,"method":"tools/list"}`)
	if list, _ := out["result"].(map[string]any)["tools"].([]any); len(list) != 2 {
		t.Errorf("tools/list: %v", out)
	}
	_, out = rpc(token, `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_notes","arguments":{"query":"онбординг"}}}`)
	if r, _ := out["result"].(map[string]any); r["isError"] != false || !strings.Contains(seen, user) || !strings.Contains(seen, "онбординг") {
		t.Errorf("call: %v, seen %q", out, seen)
	}
	_, out = rpc(token, `{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"broken"}}`)
	if r, _ := out["result"].(map[string]any); r["isError"] != true || strings.Contains(r["content"].([]any)[0].(map[string]any)["text"].(string), "db down") {
		t.Errorf("tool error must not leak details: %v", out)
	}
	_, out = rpc(token, `{"jsonrpc":"2.0","id":5,"method":"resources/list"}`)
	if e, _ := out["error"].(map[string]any); e["code"] != float64(-32601) {
		t.Errorf("unknown method: %v", out)
	}
	_, out = rpc(token, `not json`)
	if e, _ := out["error"].(map[string]any); e["code"] != float64(-32700) {
		t.Errorf("bad json: %v", out)
	}
}
