package telegram

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestDownloadAndEdit(t *testing.T) {
	var edited map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/botSECRET/getFile":
			_, _ = w.Write([]byte(`{"ok":true,"result":{"file_path":"voice/file_7.oga","file_size":4}}`))
		case "/file/botSECRET/voice/file_7.oga":
			_, _ = w.Write([]byte("OggS"))
		case "/botSECRET/editMessageText":
			_ = json.NewDecoder(r.Body).Decode(&edited)
			_, _ = w.Write([]byte(`{"ok":true,"result":true}`))
		default:
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"ok":false,"description":"Not Found"}`))
		}
	}))
	defer srv.Close()
	c := New("SECRET")
	c.BaseURL = srv.URL
	data, name, err := c.Download(context.Background(), "abc")
	if err != nil || string(data) != "OggS" || name != "file_7.oga" {
		t.Fatalf("got %q %q %v", data, name, err)
	}
	if err := c.Edit(context.Background(), 5, 9, "✅ Сохранено"); err != nil || edited["text"] != "✅ Сохранено" {
		t.Fatalf("edit %v %v", edited, err)
	}
	c.BaseURL = srv.URL + "/missing"
	if _, _, err := c.Download(context.Background(), "abc"); err == nil || strings.Contains(err.Error(), "SECRET") {
		t.Fatalf("error must hide the token: %v", err)
	}
}
