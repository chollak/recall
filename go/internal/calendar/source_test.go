package calendar

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

type plainBox struct{}

func (plainBox) Seal(s string) string { return "sealed:" + s }
func (plainBox) Open(s string) (string, error) {
	if !strings.HasPrefix(s, "sealed:") {
		return "", errors.New("bad box")
	}
	return strings.TrimPrefix(s, "sealed:"), nil
}

type fakeFetch struct {
	body string
	got  string
}

func (f *fakeFetch) Fetch(_ context.Context, url string) (string, error) {
	f.got = url
	return f.body, nil
}

func TestSource(t *testing.T) {
	if _, err := Normalize("ftp://x"); !errors.Is(err, ErrBadLink) {
		t.Error("ftp accepted")
	}
	if u, _ := Normalize(" webcal://p01-caldav.icloud.com/published/2/abc "); u != "https://p01-caldav.icloud.com/published/2/abc" {
		t.Errorf("webcal: %q", u)
	}
	tash, _ := time.LoadLocation("Asia/Tashkent")
	f := &fakeFetch{body: feed}
	src := &Source{Box: plainBox{}, Fetch: f}
	day := time.Date(2026, 12, 17, 8, 0, 0, 0, tash)
	sealed, n, err := src.Link(context.Background(), "webcal://cal.example/x.ics", day, tash)
	if err != nil || sealed != "sealed:https://cal.example/x.ics" || n != 4 {
		t.Fatalf("link %q %d %v", sealed, n, err)
	}
	got, err := src.Day(context.Background(), sealed, day, tash)
	if err != nil || len(got) != 4 || f.got != "https://cal.example/x.ics" {
		t.Errorf("day %d %v %q", len(got), err, f.got)
	}
	f.body = "<html>login</html>"
	if _, _, err := src.Link(context.Background(), "https://cal.example/x.ics", day, tash); !errors.Is(err, ErrBadLink) {
		t.Errorf("html accepted: %v", err)
	}
}
