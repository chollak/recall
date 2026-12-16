package telegram

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestSendWithButtons(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/botT0K/sendMessage" {
			t.Errorf("path %s", r.URL.Path)
		}
		_ = json.NewDecoder(r.Body).Decode(&got)
		_, _ = w.Write([]byte(`{"ok":true,"result":{"message_id":42}}`))
	}))
	defer srv.Close()
	c := New("T0K")
	c.BaseURL = srv.URL
	id, err := c.Send(context.Background(), 7, strings.Repeat("я", 5000), [][]Button{{{"Ок", "rem:done:1"}}})
	if err != nil || id != 42 {
		t.Fatalf("id=%d err=%v", id, err)
	}
	if utf8.RuneCountInString(got["text"].(string)) != MaxText {
		t.Error("text not cut to the limit")
	}
	kb := got["reply_markup"].(map[string]any)["inline_keyboard"].([]any)
	if kb[0].([]any)[0].(map[string]any)["callback_data"] != "rem:done:1" {
		t.Errorf("bad keyboard %v", kb)
	}
}

func TestErrorsHideTheToken(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(403)
		_, _ = w.Write([]byte(`{"ok":false,"description":"Forbidden: bot was blocked by the user"}`))
	}))
	defer srv.Close()
	c := New("SECRET")
	c.BaseURL = srv.URL
	_, err := c.Send(context.Background(), 7, "hi", nil)
	if err == nil || !strings.Contains(err.Error(), "blocked") || strings.Contains(err.Error(), "SECRET") {
		t.Fatalf("got %v", err)
	}
	c.BaseURL = "http://127.0.0.1:1"
	_, err = c.Send(context.Background(), 7, "hi", nil)
	if err == nil || strings.Contains(err.Error(), "SECRET") {
		t.Fatalf("network error leaks token: %v", err)
	}
}
