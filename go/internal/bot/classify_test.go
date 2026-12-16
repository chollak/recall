package bot

import (
	"reflect"
	"strings"
	"testing"
	"unicode/utf16"
)

func off(text, sub string) int { return len(utf16.Encode([]rune(text[:strings.Index(text, sub)]))) }

func TestClassify(t *testing.T) {
	text := "почитать позже example.com/a"
	cases := []struct {
		name string
		msg  Message
		want Capture
		ok   bool
	}{
		{"link with short comment", Message{Text: text, Entities: []Entity{{Type: "url", Offset: off(text, "example"), Length: 13}}},
			Capture{Type: "link", SourceURL: "https://example.com/a", RawText: "почитать позже"}, true},
		{"hidden text link", Message{Text: "статья", Entities: []Entity{{Type: "text_link", Offset: 0, Length: 6, URL: "https://x.dev/p"}}},
			Capture{Type: "link", SourceURL: "https://x.dev/p", RawText: "статья"}, true},
		{"emoji before url", Message{Text: "🔥 https://x.dev/a", Entities: []Entity{{Type: "url", Offset: 3, Length: 15}}},
			Capture{Type: "link", SourceURL: "https://x.dev/a", RawText: "🔥"}, true},
		{"channel post", Message{Text: "новость", ForwardOrigin: &Origin{Type: "channel", MessageID: 77, Chat: &Chat{Title: "Канал", Username: "chan"}}},
			Capture{Type: "telegram_post", RawText: "новость", SourceURL: "https://t.me/chan/77", Title: "Канал"}, true},
		{"hidden user", Message{Text: "текст", ForwardOrigin: &Origin{Type: "hidden_user", SenderUserName: "Аноним"}},
			Capture{Type: "telegram_post", RawText: "текст", Title: "Аноним"}, true},
		{"group caption", Message{Caption: "из группы", ForwardOrigin: &Origin{Type: "chat", SenderChat: &Chat{Title: "Простые финансы"}}},
			Capture{Type: "telegram_post", RawText: "из группы", Title: "Простые финансы"}, true},
		{"empty forward", Message{ForwardOrigin: &Origin{Type: "hidden_user", SenderUserName: "x"}}, Capture{}, false},
		{"audio", Message{Audio: &Media{FileID: "a", Duration: 90}}, Capture{Type: "voice", FileID: "a", Duration: 90}, true},
		{"blank", Message{Text: "   "}, Capture{}, false},
	}
	for _, c := range cases {
		got, ok := Classify(&c.msg)
		if ok != c.ok || !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: got %+v %v", c.name, got, ok)
		}
	}

	long := strings.Repeat("длинная мысль ", 30) + "https://x.dev"
	if got, _ := Classify(&Message{Text: long, Entities: []Entity{{Type: "url", Offset: off(long, "https"), Length: 13}}}); got.Type != "note" {
		t.Errorf("long text with a link must be a note: %+v", got)
	}
	fwd := "Богатство — это баланс доходов и расходов https://example.com/a"
	got, _ := Classify(&Message{Text: fwd, Entities: []Entity{{Type: "url", Offset: off(fwd, "https"), Length: 21}},
		ForwardOrigin: &Origin{Type: "user", SenderUser: &User{FirstName: "Азиз", LastName: "Каримов"}}})
	if got != (Capture{Type: "telegram_post", RawText: fwd, SourceURL: "https://example.com/a", Title: "Азиз Каримов"}) {
		t.Errorf("forward from a person: %+v", got)
	}
}

func TestLinkURLs(t *testing.T) {
	text := "a.dev/x b.dev c.dev/x#top a.dev/x/"
	var entities []Entity
	for _, u := range []string{"a.dev/x", "b.dev", "c.dev/x#top", "a.dev/x/"} {
		entities = append(entities, Entity{Type: "url", Offset: strings.LastIndex(text, u), Length: len(u)})
	}
	entities[0].Offset = 0
	got := LinkURLs(&Message{Text: text, Entities: entities})
	if want := []string{"https://a.dev/x", "https://b.dev/", "https://c.dev/x"}; !reflect.DeepEqual(got, want) {
		t.Errorf("got %v", got)
	}
}

func TestNormalizeURL(t *testing.T) {
	for in, want := range map[string]string{
		"https://x.dev/a/?utm_source=tg&id=2#h": "https://x.dev/a?id=2",
		"https://impeccable.style/":             "https://impeccable.style/",
		"https://X.dev":                         "https://x.dev/",
	} {
		if got := NormalizeURL(in); got != want {
			t.Errorf("%s: got %s", in, got)
		}
	}
}
