package extract

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func mustURL(s string) *url.URL { u, _ := url.Parse(s); return u }

const article = `<!doctype html><html><head><title>Site | Post</title><meta property="og:title" content="OG title"></head>
<body><nav>Home About</nav><article><h1>Заголовок статьи</h1>
<p>Первый абзац длинной статьи о том, как устроена память и почему заметки нужно связывать между собой, иначе они теряются.</p>
<p>Второй абзац продолжает мысль: связи важнее папок, а короткие мысли легче вспоминать, чем длинные конспекты целиком.</p>
<ul><li>один</li><li>два</li></ul><script>alert(1)</script></article><footer>© 2026</footer></body></html>`

func TestExtractArticle(t *testing.T) {
	got := ExtractPage(article, mustURL("https://example.com/post"))
	if got.Title == "" || !strings.Contains(got.Text, "Первый абзац") || !strings.Contains(got.Text, "- один\n\n- два") {
		t.Fatalf("got %+v", got)
	}
	if strings.Contains(got.Text, "alert") || strings.Contains(got.Text, "© 2026") {
		t.Errorf("chrome leaked: %q", got.Text)
	}
}

func TestNodeTextFallback(t *testing.T) {
	got := ExtractArticle(`<html><head><title> T </title></head><body><nav>menu</nav><div>a</div><div>b</div></body></html>`, mustURL("https://x.io/"))
	if got.Title != "T" || got.Text != "a\n\nb" {
		t.Errorf("got %+v", got)
	}
}

func TestExtractPlainAndMarkdown(t *testing.T) {
	md := "---\nname: \"My skill\"\n---\n# Heading\n\n\n\ntext   here\r\n"
	if got := ExtractPage(md, mustURL("https://raw.githubusercontent.com/a/b/main/SKILL.md")); got.Title != "My skill" || !strings.HasSuffix(got.Text, "# Heading\n\ntext here") {
		t.Errorf("got %+v", got)
	}
	if got := ExtractPage("# Only heading\nbody", mustURL("https://x.io/notes")); got.Title != "Only heading" {
		t.Errorf("got %+v", got)
	}
}

func TestReadableURL(t *testing.T) {
	if got := ReadableURL("https://github.com/a/b/blob/main/docs/x.md"); got != "https://raw.githubusercontent.com/a/b/main/docs/x.md" {
		t.Error(got)
	}
	if got := ReadableURL("https://github.com/a/b"); got != "https://github.com/a/b" {
		t.Error(got)
	}
}

func TestChunk(t *testing.T) {
	if Chunk("  ", 100) != nil || len(Chunk("short", 100)) != 1 {
		t.Fatal("trivial cases")
	}
	para := strings.Repeat("слово ", 30) // 180 runes
	text := strings.Repeat(para+"\n\n", 6)
	chunks := Chunk(text, 400)
	if len(chunks) < 3 {
		t.Fatalf("got %d chunks", len(chunks))
	}
	for _, c := range chunks {
		if runes(c) > 400 {
			t.Errorf("chunk of %d runes", runes(c))
		}
	}
	long := strings.Repeat("Предложение номер один. ", 40)
	for _, c := range Chunk(long, 200) {
		if runes(c) > 200 {
			t.Errorf("sentence chunk of %d runes", runes(c))
		}
	}
	if got := Chunk(strings.Repeat("x", 250), 100); len(got) != 3 || got[0] != strings.Repeat("x", 100) {
		t.Errorf("hard split %v", got)
	}
}

func TestFetch(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/page":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write([]byte("<p>hi</p>"))
		case "/pdf":
			w.Header().Set("Content-Type", "application/pdf")
		case "/big":
			w.Header().Set("Content-Type", "text/plain")
			_, _ = w.Write([]byte(strings.Repeat("a", maxPageBytes+10)))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()
	ctx := context.Background()
	open := NewFetcher(true)
	if body, err := open.Fetch(ctx, srv.URL+"/page"); err != nil || body != "<p>hi</p>" {
		t.Fatalf("got %q, %v", body, err)
	}
	for _, path := range []string{"/pdf", "/big", "/missing"} {
		if _, err := open.Fetch(ctx, srv.URL+path); !errors.Is(err, ErrFetch) {
			t.Errorf("%s: %v", path, err)
		}
	}
	guarded := NewFetcher(false)
	for _, u := range []string{srv.URL + "/page", "http://localhost/", "http://100.100.1.1/", "ftp://x.io/", "http://[::1]/"} {
		if _, err := guarded.Fetch(ctx, u); !errors.Is(err, ErrFetch) {
			t.Errorf("%s must be refused: %v", u, err)
		}
	}
}
