package contacts

import (
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// ICloudURL is where iCloud's CardDAV discovery starts.
const ICloudURL = "https://contacts.icloud.com/"

// ErrAuth means the server rejected the Apple ID or the app password.
var ErrAuth = errors.New("contacts: iCloud rejected the Apple ID or app password")

// Client talks CardDAV with Basic auth: principal → address book home → books → cards.
type Client struct {
	BaseURL string
	HTTP    *http.Client
}

// NewICloud returns a client for iCloud with a 60 s budget per request.
func NewICloud() *Client {
	return &Client{BaseURL: ICloudURL, HTTP: &http.Client{
		Timeout: 60 * time.Second,
		// Redirects are followed by hand: Go would turn a PROPFIND into a GET and drop the
		// password on the way to another host.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

type multistatus struct {
	Responses []struct {
		Href      string `xml:"DAV: href"`
		Propstats []struct {
			Status string  `xml:"DAV: status"`
			Prop   davProp `xml:"DAV: prop"`
		} `xml:"DAV: propstat"`
	} `xml:"DAV: response"`
}

const (
	principalBody = `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>`
	homeBody      = `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav"><d:prop><card:addressbook-home-set/></d:prop></d:propfind>`
	booksBody     = `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>`
	cardsBody     = `<?xml version="1.0" encoding="utf-8"?><card:addressbook-query xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav"><d:prop><d:getetag/><card:address-data/></d:prop></card:addressbook-query>`
)

// Fetch downloads and parses every card of every address book of the account.
func (c *Client) Fetch(ctx context.Context, username, password string) ([]Card, error) {
	ms, at, err := c.call(ctx, "PROPFIND", c.BaseURL, "0", principalBody, username, password)
	if err != nil {
		return nil, err
	}
	principal := first(ms, func(p davProp) string { return p.Principal.Href })
	if principal == "" {
		return nil, errors.New("contacts: no current-user-principal")
	}
	ms, at, err = c.call(ctx, "PROPFIND", resolve(at, principal), "0", homeBody, username, password)
	if err != nil {
		return nil, err
	}
	home := first(ms, func(p davProp) string { return p.Home.Href })
	if home == "" {
		return nil, errors.New("contacts: no addressbook-home-set")
	}
	homeURL := resolve(at, home)
	ms, at, err = c.call(ctx, "PROPFIND", homeURL, "1", booksBody, username, password)
	if err != nil {
		return nil, err
	}
	var books []string
	for _, r := range ms.Responses {
		for _, ps := range r.Propstats {
			if ps.Prop.Type.AddressBook != nil {
				books = append(books, resolve(at, r.Href))
			}
		}
	}
	var cards []Card
	for _, book := range books {
		ms, _, err := c.call(ctx, "REPORT", book, "1", cardsBody, username, password)
		if err != nil {
			return nil, err
		}
		for _, r := range ms.Responses {
			for _, ps := range r.Propstats {
				if card, ok := ParseVCard(ps.Prop.AddressData); ok {
					cards = append(cards, card)
				}
			}
		}
	}
	return cards, nil
}

// davProp is the union of the properties Fetch asks for.
type davProp struct {
	Principal struct {
		Href string `xml:"DAV: href"`
	} `xml:"DAV: current-user-principal"`
	Home struct {
		Href string `xml:"DAV: href"`
	} `xml:"urn:ietf:params:xml:ns:carddav addressbook-home-set"`
	Type struct {
		AddressBook *struct{} `xml:"urn:ietf:params:xml:ns:carddav addressbook"`
	} `xml:"DAV: resourcetype"`
	AddressData string `xml:"urn:ietf:params:xml:ns:carddav address-data"`
}

func first(ms *multistatus, pick func(davProp) string) string {
	for _, r := range ms.Responses {
		for _, ps := range r.Propstats {
			if v := strings.TrimSpace(pick(ps.Prop)); v != "" {
				return v
			}
		}
	}
	return ""
}

func resolve(base, ref string) string {
	b, err := url.Parse(base)
	if err != nil {
		return ref
	}
	r, err := url.Parse(strings.TrimSpace(ref))
	if err != nil {
		return ref
	}
	return b.ResolveReference(r).String()
}

// call sends one WebDAV request, following up to 5 redirects with the same method, body
// and credentials, and returns the parsed multistatus and the URL that answered.
func (c *Client) call(ctx context.Context, method, target, depth, body, username, password string) (*multistatus, string, error) {
	for hop := 0; hop < 5; hop++ {
		if !sameSite(c.BaseURL, target) {
			return nil, "", fmt.Errorf("contacts: refusing to send credentials to %s", hostOf(target))
		}
		req, err := http.NewRequestWithContext(ctx, method, target, strings.NewReader(body))
		if err != nil {
			return nil, "", err
		}
		req.SetBasicAuth(username, password)
		req.Header.Set("Depth", depth)
		req.Header.Set("Content-Type", "application/xml; charset=utf-8")
		resp, err := c.HTTP.Do(req)
		if err != nil {
			return nil, "", fmt.Errorf("contacts: %s: %w", method, err)
		}
		data, err := io.ReadAll(io.LimitReader(resp.Body, 64<<20))
		resp.Body.Close()
		if err != nil {
			return nil, "", fmt.Errorf("contacts: read %s: %w", method, err)
		}
		switch {
		case resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden:
			return nil, "", ErrAuth
		case resp.StatusCode >= 300 && resp.StatusCode < 400:
			loc := resp.Header.Get("Location")
			if loc == "" {
				return nil, "", fmt.Errorf("contacts: %s redirect without Location", method)
			}
			target = resolve(target, loc)
			continue
		case resp.StatusCode != http.StatusMultiStatus:
			return nil, "", fmt.Errorf("contacts: %s answered %d", method, resp.StatusCode)
		}
		var ms multistatus
		if err := xml.Unmarshal(data, &ms); err != nil {
			return nil, "", fmt.Errorf("contacts: bad %s answer: %w", method, err)
		}
		return &ms, target, nil
	}
	return nil, "", fmt.Errorf("contacts: too many redirects")
}

func hostOf(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	return u.Hostname()
}

// sameSite: the password only goes to the base URL's scheme and site, e.g. any
// *.icloud.com host for contacts.icloud.com (iCloud moves each account to pNN-contacts).
func sameSite(base, target string) bool {
	b, err1 := url.Parse(base)
	t, err2 := url.Parse(target)
	if err1 != nil || err2 != nil || b.Scheme != t.Scheme {
		return false
	}
	site := func(h string) string {
		labels := strings.Split(h, ".")
		if len(labels) <= 2 {
			return h
		}
		return strings.Join(labels[len(labels)-2:], ".")
	}
	if net.ParseIP(b.Hostname()) != nil {
		return b.Host == t.Host
	}
	return site(b.Hostname()) == site(t.Hostname())
}
