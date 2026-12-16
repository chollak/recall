package ai

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestTranscribe(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/audio/transcriptions" || r.FormValue("model") != TranscriptionModel {
			t.Errorf("path %s model %q", r.URL.Path, r.FormValue("model"))
		}
		f, h, err := r.FormFile("file")
		if err != nil || h.Filename != "voice.ogg" {
			t.Fatalf("file: %v", err)
		}
		data, _ := io.ReadAll(f)
		if string(data) != "OggS" {
			t.Errorf("data %q", data)
		}
		_, _ = w.Write([]byte(`{"text":"привет"}`))
	}))
	defer srv.Close()
	var got Usage
	o := NewOpenAI("k", func(_ context.Context, u Usage) error { got = u; return nil }, nil)
	o.BaseURL = srv.URL
	text, err := o.Transcribe(context.Background(), Call{Purpose: "transcribe_voice", UserID: "u"},
		Audio{Data: []byte("OggS"), Filename: "voice.ogg", MimeType: "audio/ogg", DurationSec: 120})
	if err != nil || text != "привет" {
		t.Fatalf("got %q, %v", text, err)
	}
	if got.Model != TranscriptionModel || got.CostUSD != 0.006 {
		t.Errorf("recorded %+v", got)
	}
}
