package bot

import "testing"

func TestIsQuestion(t *testing.T) {
	cases := map[string]bool{
		"Кто знает PHP?":                      true,
		"что мы решили с Алишером":            true,
		"Покажи напоминания на завтра":        true,
		"когда-нибудь съездить в Самарканд":   false,
		"Что-то интересное: онбординг важнее": false,
		"Напомни в пятницу отправить договор": false,
		"мысль про онбординг":                 false,
		"что":                                 false,
		"посмотреть https://x.dev/a?":         false,
	}
	for text, want := range cases {
		m := &Message{Text: text}
		if u := "https://x.dev/a"; text == "посмотреть https://x.dev/a?" {
			m.Entities = []Entity{{Type: "url", Offset: 11, Length: len(u)}}
		}
		if got := IsQuestion(m); got != want {
			t.Errorf("%q: got %v", text, got)
		}
	}
	if IsQuestion(&Message{Text: "кто это?", ForwardOrigin: &Origin{}}) {
		t.Error("a forwarded post is never a question")
	}
}
