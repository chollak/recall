package contacts

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
)

const bobur = "BEGIN:VCARD\r\nVERSION:3.0\r\nN:Karimov;Bobur;;;\r\nFN:Bobur Karimov\r\nORG:Acme\\, Inc;Dev\r\nNOTE:line one\\nline\r\n  two\r\nBDAY:1604-03-08\r\nitem1.X-ABRELATEDNAMES:Aziza\r\nitem1.X-ABLABEL:_$!<Sister>!$_\r\nRELATED;VALUE=text;TYPE=Friend:Timur\r\nUID:u-bobur\r\nEND:VCARD\r\n"

const family = "BEGIN:VCARD\nVERSION:3.0\nFN:Семья\nX-ADDRESSBOOKSERVER-KIND:group\nX-ADDRESSBOOKSERVER-MEMBER:urn:uuid:u-bobur\nUID:g-family\nEND:VCARD"

func TestParseVCard(t *testing.T) {
	got, ok := ParseVCard(bobur)
	want := Card{UID: "u-bobur", Name: "Bobur Karimov", Org: "Acme, Inc", Note: "line one\nline two", Birthday: "--03-08",
		Related: []Related{{"Aziza", "Sister"}, {"Timur", "friend"}}}
	if !ok || !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v", got)
	}
	g, ok := ParseVCard(family)
	if !ok || !g.Group || g.Name != "Семья" || !reflect.DeepEqual(g.Members, []string{"u-bobur"}) {
		t.Errorf("group %+v", g)
	}
	if c, _ := ParseVCard("BEGIN:VCARD\nN:Ли;Анна;;;\nBDAY:19900102\nUID:x\nEND:VCARD"); c.Name != "Анна Ли" || c.Birthday != "1990-01-02" {
		t.Errorf("name from N: %+v", c)
	}
	if _, ok := ParseVCard("BEGIN:VCARD\nFN:No uid\nEND:VCARD"); ok {
		t.Error("a card without UID must be skipped")
	}
}

func TestToContacts(t *testing.T) {
	b, _ := ParseVCard(bobur)
	g, _ := ParseVCard(family)
	got := ToContacts([]Card{b, g, g})
	if len(got) != 1 || got[0].ExternalID != "u-bobur" || !reflect.DeepEqual(got[0].Groups, []string{"Семья"}) {
		t.Errorf("got %+v", got)
	}
}

func TestSecretBoxOpensNodeSealed(t *testing.T) {
	box, err := NewSecretBox("a-test-server-secret")
	if err != nil {
		t.Fatal(err)
	}
	// Sealed by createSecretBox in packages/core with the same secret.
	plain, err := box.Open("v1.BwcHBwcHBwcHBwcH.9bEg0Y-2fS2Hn6CFizOcjw.OhlJw6Qp4ul_W80-J9K-a1o")
	if err != nil || plain != "пароль-abcd" {
		t.Fatalf("got %q, %v", plain, err)
	}
	if back, err := box.Open(box.Seal("abcd-efgh")); err != nil || back != "abcd-efgh" {
		t.Fatalf("round trip %q, %v", back, err)
	}
	other, _ := NewSecretBox("another-server-secret")
	if _, err := other.Open(box.Seal("x")); err == nil {
		t.Fatal("a wrong key must not open")
	}
	if _, err := NewSecretBox("short"); err == nil {
		t.Fatal("short secret accepted")
	}
}

func davServer(t *testing.T) *httptest.Server {
	t.Helper()
	var srv *httptest.Server
	ms := func(inner string) string {
		return `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav">` + inner + `</d:multistatus>`
	}
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if u, p, _ := r.BasicAuth(); u != "me@icloud.com" || p != "app-pass" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		body, _ := io.ReadAll(r.Body)
		var out string
		switch {
		case r.URL.Path == "/":
			http.Redirect(w, r, "/root/", http.StatusMovedPermanently)
			return
		case r.Method == "PROPFIND" && r.URL.Path == "/root/" && strings.Contains(string(body), "current-user-principal"):
			out = ms(`<d:response><d:href>/root/</d:href><d:propstat><d:prop><d:current-user-principal><d:href>/123/principal/</d:href></d:current-user-principal></d:prop></d:propstat></d:response>`)
		case r.Method == "PROPFIND" && r.URL.Path == "/123/principal/":
			out = ms(fmt.Sprintf(`<d:response><d:href>/123/principal/</d:href><d:propstat><d:prop><card:addressbook-home-set><d:href>%s/123/carddav/</d:href></card:addressbook-home-set></d:prop></d:propstat></d:response>`, srv.URL))
		case r.Method == "PROPFIND" && r.URL.Path == "/123/carddav/" && r.Header.Get("Depth") == "1":
			out = ms(`<d:response><d:href>/123/carddav/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>` +
				`<d:response><d:href>card/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><card:addressbook/></d:resourcetype></d:prop></d:propstat></d:response>`)
		case r.Method == "REPORT" && r.URL.Path == "/123/carddav/card/":
			out = ms(`<d:response><d:href>/123/carddav/card/1.vcf</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag><card:address-data>` + xmlEscape(bobur) + `</card:address-data></d:prop></d:propstat></d:response>` +
				`<d:response><d:href>/123/carddav/card/2.vcf</d:href><d:propstat><d:prop><card:address-data>` + xmlEscape(family) + `</card:address-data></d:prop></d:propstat></d:response>`)
		default:
			t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.WriteHeader(http.StatusMultiStatus)
		_, _ = io.WriteString(w, out)
	}))
	t.Cleanup(srv.Close)
	return srv
}

func xmlEscape(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(s)
}

func TestFetch(t *testing.T) {
	srv := davServer(t)
	c := NewICloud()
	c.BaseURL = srv.URL + "/"
	cards, err := c.Fetch(context.Background(), "me@icloud.com", "app-pass")
	if err != nil {
		t.Fatal(err)
	}
	if len(cards) != 2 || cards[0].Name != "Bobur Karimov" || !cards[1].Group {
		t.Fatalf("got %+v", cards)
	}
	if _, err := c.Fetch(context.Background(), "me@icloud.com", "wrong"); !errors.Is(err, ErrAuth) {
		t.Fatalf("want ErrAuth, got %v", err)
	}
}

func TestSameSite(t *testing.T) {
	for _, tc := range []struct {
		target string
		ok     bool
	}{
		{"https://p45-contacts.icloud.com:443/123/carddav/", true},
		{"https://contacts.icloud.com/x", true},
		{"https://evil.example.com/", false},
		{"http://p45-contacts.icloud.com/", false},
	} {
		if got := sameSite(ICloudURL, tc.target); got != tc.ok {
			t.Errorf("%s: got %v", tc.target, got)
		}
	}
}
