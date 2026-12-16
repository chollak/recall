// Package extract turns a fetched page into the text Recall analyses and indexes. It
// mirrors packages/core/src/extract.ts and chunk.ts.
package extract

import (
	"net/url"
	"regexp"
	"strings"

	readability "github.com/go-shiori/go-readability"
	"golang.org/x/net/html"
)

// MaxArticleChars keeps prompts and chunks bounded; long reads are cut, not rejected.
const MaxArticleChars = 40000

// Article is a page's title (may be empty) and main text.
type Article struct {
	Title string
	Text  string
}

var blockTags = setOf("address", "article", "aside", "blockquote", "dd", "details", "div", "dl", "dt",
	"figcaption", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main",
	"nav", "ol", "p", "pre", "section", "summary", "table", "tr", "ul")

// Page chrome and non-text: never part of what the page says.
var skipTags = setOf("script", "style", "noscript", "template", "svg", "canvas", "iframe", "button",
	"form", "select", "nav", "footer")

var paragraphTags = setOf("p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "ol", "table", "section", "article")

func setOf(xs ...string) map[string]bool {
	m := make(map[string]bool, len(xs))
	for _, x := range xs {
		m[x] = true
	}
	return m
}

var (
	spaces    = regexp.MustCompile("[ \t ]+")
	lineSpace = regexp.MustCompile(` *\n *`)
	manyLines = regexp.MustCompile(`\n{3,}`)
)

func collapse(text string) string {
	text = spaces.ReplaceAllString(text, " ")
	text = lineSpace.ReplaceAllString(text, "\n")
	return strings.TrimSpace(manyLines.ReplaceAllString(text, "\n\n"))
}

func textContent(n *html.Node) string {
	var b strings.Builder
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.TextNode {
			b.WriteString(n.Data)
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(n)
	return b.String()
}

// NodeText is the visible text of a subtree with line breaks between blocks.
func NodeText(root *html.Node) string {
	var b strings.Builder
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		switch n.Type {
		case html.TextNode:
			b.WriteString(n.Data)
			return
		case html.ElementNode, html.DocumentNode:
		default:
			return
		}
		tag := strings.ToLower(n.Data)
		if n.Type == html.ElementNode {
			if skipTags[tag] {
				return
			}
			if tag == "br" {
				b.WriteString("\n")
				return
			}
			if tag == "pre" {
				b.WriteString("\n\n" + textContent(n) + "\n\n")
				return
			}
		}
		block := n.Type == html.ElementNode && blockTags[tag]
		sep := "\n"
		if paragraphTags[tag] {
			sep = "\n\n"
		}
		if block {
			b.WriteString(sep)
		}
		if tag == "li" {
			b.WriteString("- ")
		}
		if tag == "td" || tag == "th" {
			b.WriteString(" ")
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
		if block {
			b.WriteString(sep)
		}
	}
	walk(root)
	return collapse(b.String())
}

func find(n *html.Node, match func(*html.Node) bool) *html.Node {
	if match(n) {
		return n
	}
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		if f := find(c, match); f != nil {
			return f
		}
	}
	return nil
}

func attr(n *html.Node, key string) string {
	for _, a := range n.Attr {
		if strings.EqualFold(a.Key, key) {
			return a.Val
		}
	}
	return ""
}

// ExtractArticle reads the main text of an HTML page with Readability (the engine of
// Firefox Reader View), falling back to the body without navigation and footer.
func ExtractArticle(page string, pageURL *url.URL) Article {
	doc, err := html.Parse(strings.NewReader(page))
	if err != nil {
		return Article{}
	}
	isTag := func(name string) func(*html.Node) bool {
		return func(n *html.Node) bool { return n.Type == html.ElementNode && n.Data == name }
	}
	title := ""
	if t := find(doc, isTag("title")); t != nil {
		title = strings.TrimSpace(textContent(t))
	}
	og := ""
	if m := find(doc, func(n *html.Node) bool { return isTag("meta")(n) && attr(n, "property") == "og:title" }); m != nil {
		og = strings.TrimSpace(attr(m, "content"))
	}
	text, readTitle := "", ""
	parser := readability.NewParser()
	parser.CharThresholds = 200
	// Readability changes the tree it reads, so it gets its own copy.
	if art, err := parser.Parse(strings.NewReader(page), pageURL); err == nil && art.Node != nil {
		text = NodeText(art.Node)
		readTitle = strings.TrimSpace(art.Title)
	}
	if text == "" {
		if body := find(doc, isTag("body")); body != nil {
			text = NodeText(body)
		}
	}
	return Article{Title: firstNonEmpty(readTitle, og, title), Text: cut(text, MaxArticleChars)}
}

func firstNonEmpty(xs ...string) string {
	for _, x := range xs {
		if x != "" {
			return x
		}
	}
	return ""
}

func cut(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

var (
	frontMatter = regexp.MustCompile(`^---\n([\s\S]*?)\n---`)
	frontTitle  = regexp.MustCompile(`(?m)^(?:name|title):\s*["']?(.+?)["']?\s*$`)
	firstH1     = regexp.MustCompile(`(?m)^#\s+(.+)$`)
	textFile    = regexp.MustCompile(`(?i)\.(md|markdown|txt)$`)
)

func markdownTitle(text string) string {
	if m := frontMatter.FindStringSubmatch(text); m != nil {
		if t := frontTitle.FindStringSubmatch(m[1]); t != nil && strings.TrimSpace(t[1]) != "" {
			return strings.TrimSpace(t[1])
		}
	}
	if m := firstH1.FindStringSubmatch(text); m != nil {
		return strings.TrimSpace(m[1])
	}
	return ""
}

// IsPlainText: a .md/.txt path, or a body that does not start with a tag.
func IsPlainText(body string, pageURL *url.URL) bool {
	if textFile.MatchString(pageURL.Path) {
		return true
	}
	return !strings.HasPrefix(strings.TrimSpace(body), "<")
}

// ExtractPage passes Markdown and plain text through and reads HTML with Readability.
func ExtractPage(body string, pageURL *url.URL) Article {
	if !IsPlainText(body, pageURL) {
		return ExtractArticle(body, pageURL)
	}
	text := collapse(strings.ReplaceAll(body, "\r\n", "\n"))
	return Article{Title: markdownTitle(text), Text: cut(text, MaxArticleChars)}
}

var githubBlob = regexp.MustCompile(`^/([^/]+)/([^/]+)/blob/(.+)$`)

// ReadableURL is where to read a link from: a GitHub file page becomes its raw copy.
func ReadableURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return raw
	}
	if u.Hostname() == "github.com" {
		if m := githubBlob.FindStringSubmatch(u.Path); m != nil {
			return "https://raw.githubusercontent.com/" + m[1] + "/" + m[2] + "/" + m[3]
		}
	}
	return raw
}
