package bot

import (
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf16"
)

// Capture is what a Telegram message becomes in the base, before any AI processing.
type Capture struct {
	Type      string // link, note, telegram_post, voice
	SourceURL string
	RawText   string
	Title     string
	FileID    string
	Duration  int
}

const (
	// linkCommentLimit: a longer comment around a URL makes the message a note.
	linkCommentLimit = 280
	// MaxLinksPerMessage links of one message become separate records.
	MaxLinksPerMessage = 10
)

var (
	utmKey  = regexp.MustCompile(`(?i)^utm_`)
	slashes = regexp.MustCompile(`/+$`)
	scheme  = regexp.MustCompile(`(?i)^https?://`)
)

// NormalizeURL gives one spelling per page: no #fragment, no utm_* tracking, no trailing
// slash on a path. Mirrors normalizeUrl (WHATWG URL serialisation for the usual cases).
func NormalizeURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return raw
	}
	u.Fragment, u.RawFragment = "", ""
	u.Host = strings.ToLower(u.Host)
	if u.RawQuery != "" {
		var kept []string
		for _, pair := range strings.Split(u.RawQuery, "&") {
			key := pair
			if i := strings.IndexByte(pair, '='); i >= 0 {
				key = pair[:i]
			}
			if !utmKey.MatchString(key) {
				kept = append(kept, pair)
			}
		}
		u.RawQuery = strings.Join(kept, "&")
	}
	if len(u.Path) > 1 {
		u.Path = slashes.ReplaceAllString(u.Path, "")
		u.RawPath = ""
	}
	if u.Path == "" {
		u.Path = "/"
	}
	return u.String()
}

// slice16 cuts text by UTF-16 offsets, the units Telegram entities use.
func slice16(units []uint16, from, to int) string {
	if from < 0 {
		from = 0
	}
	if to > len(units) {
		to = len(units)
	}
	if from >= to {
		return ""
	}
	return string(utf16.Decode(units[from:to]))
}

func urlsIn(text string, entities []Entity) []string {
	units := utf16.Encode([]rune(text))
	var out []string
	seen := map[string]bool{}
	for _, e := range entities {
		var u string
		switch e.Type {
		case "text_link":
			u = e.URL
		case "url":
			u = slice16(units, e.Offset, e.Offset+e.Length)
			if !scheme.MatchString(u) {
				u = "https://" + u
			}
		default:
			continue
		}
		if u = NormalizeURL(u); !seen[u] {
			seen[u] = true
			out = append(out, u)
		}
	}
	return out
}

func stripURLs(text string, entities []Entity) string {
	units := utf16.Encode([]rune(text))
	var b strings.Builder
	last := 0
	for _, e := range sortedURLs(entities) {
		if e.Offset < last {
			continue
		}
		b.WriteString(slice16(units, last, e.Offset))
		last = e.Offset + e.Length
	}
	b.WriteString(slice16(units, last, len(units)))
	return strings.TrimSpace(b.String())
}

func sortedURLs(entities []Entity) []Entity {
	var out []Entity
	for _, e := range entities {
		if e.Type == "url" {
			out = append(out, e)
		}
	}
	for i := 1; i < len(out); i++ {
		for j := i; j > 0 && out[j].Offset < out[j-1].Offset; j-- {
			out[j], out[j-1] = out[j-1], out[j]
		}
	}
	return out
}

func textOf(m *Message) (string, []Entity) {
	if m.Text != "" {
		return m.Text, m.Entities
	}
	return m.Caption, m.CaptionEntities
}

// LinkURLs lists every link of a message once, in order (at most MaxLinksPerMessage).
func LinkURLs(m *Message) []string {
	text, entities := textOf(m)
	urls := urlsIn(text, entities)
	if len(urls) > MaxLinksPerMessage {
		urls = urls[:MaxLinksPerMessage]
	}
	return urls
}

// Classify maps a message to a capture; ok is false when it can't be saved yet.
func Classify(m *Message) (Capture, bool) {
	if v := m.Voice; v != nil || m.Audio != nil {
		if v == nil {
			v = m.Audio
		}
		return Capture{Type: "voice", FileID: v.FileID, Duration: v.Duration}, true
	}
	text, entities := textOf(m)
	// Anything forwarded is someone else's words: a post, never "tidied" as the user's own.
	if o := m.ForwardOrigin; o != nil {
		if o.Type == "channel" && o.Chat != nil {
			c := Capture{Type: "telegram_post", RawText: text, Title: o.Chat.Title}
			if o.Chat.Username != "" {
				c.SourceURL = "https://t.me/" + o.Chat.Username + "/" + strconv.FormatInt(o.MessageID, 10)
			}
			return c, true
		}
		if strings.TrimSpace(text) == "" {
			return Capture{}, false
		}
		author := "Чат"
		switch {
		case o.Type == "user" && o.SenderUser != nil:
			author = o.SenderUser.Name()
		case o.Type == "hidden_user":
			author = o.SenderUserName
		case o.SenderChat != nil && o.SenderChat.Title != "":
			author = o.SenderChat.Title
		}
		c := Capture{Type: "telegram_post", RawText: strings.TrimSpace(text), Title: author}
		if urls := urlsIn(text, entities); len(urls) > 0 {
			c.SourceURL = urls[0]
		}
		return c, true
	}
	if strings.TrimSpace(text) == "" {
		return Capture{}, false
	}
	if urls := urlsIn(text, entities); len(urls) > 0 {
		comment := stripURLs(text, entities)
		if len(utf16.Encode([]rune(comment))) <= linkCommentLimit {
			return Capture{Type: "link", SourceURL: urls[0], RawText: comment}, true
		}
	}
	return Capture{Type: "note", RawText: strings.TrimSpace(text)}, true
}
