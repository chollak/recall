package logx

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

func TestShipperSendsBatches(t *testing.T) {
	var mu sync.Mutex
	var got []map[string]any
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok" {
			t.Errorf("auth %q", r.Header.Get("Authorization"))
		}
		var lines []map[string]any
		if err := json.NewDecoder(r.Body).Decode(&lines); err != nil {
			t.Errorf("body: %v", err)
		}
		mu.Lock()
		got = append(got, lines...)
		mu.Unlock()
		w.WriteHeader(http.StatusAccepted)
	}))
	defer srv.Close()
	s := newShipper(srv.URL, "tok", srv.Client(), func(err error) { t.Errorf("ship: %v", err) })
	log := New(s, "info", "recall-go")
	log.Info("one", "n", 1)
	log.Warn("two")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	s.Close(ctx)
	mu.Lock()
	defer mu.Unlock()
	if len(got) != 2 || got[0]["message"] != "one" || got[1]["level"] != "warn" || got[0]["dt"] == nil || got[0]["service"] != "recall-go" {
		t.Fatalf("got %v", got)
	}
}
