package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
)

func TestHealthz(t *testing.T) {
	db := store.TestPool(t)
	h := routes(db, logx.New(io.Discard, "error", "test"))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != http.StatusOK || rec.Body.String() != `{"ok":true}` {
		t.Fatalf("got %d %q", rec.Code, rec.Body.String())
	}
	db.Close()
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("closed pool: got %d", rec.Code)
	}
}
