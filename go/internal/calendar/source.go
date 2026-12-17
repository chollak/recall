package calendar

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
)

// Sealer keeps the calendar link encrypted at rest (contacts.SecretBox).
type Sealer interface {
	Seal(plain string) string
	Open(sealed string) (string, error)
}

// Fetcher downloads text with the private-network guard (extract.Fetcher).
type Fetcher interface {
	Fetch(ctx context.Context, url string) (string, error)
}

// Source reads a person's calendar from its sealed secret link.
type Source struct {
	Box   Sealer
	Fetch Fetcher
}

// ErrBadLink: the text is not an http(s) or webcal link.
var ErrBadLink = errors.New("not a calendar link")

// Normalize turns webcal:// into https:// and checks that the link is a web address.
func Normalize(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if rest, ok := strings.CutPrefix(raw, "webcal://"); ok {
		raw = "https://" + rest
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return "", ErrBadLink
	}
	return u.String(), nil
}

// Link checks a link the person sent by reading it once, and returns it sealed for storage
// with the number of meetings on the given day.
func (s *Source) Link(ctx context.Context, raw string, day time.Time, loc *time.Location) (string, int, error) {
	link, err := Normalize(raw)
	if err != nil {
		return "", 0, err
	}
	events, err := s.read(ctx, link, loc)
	if err != nil {
		return "", 0, err
	}
	return s.Box.Seal(link), len(OnDay(events, day, loc)), nil
}

// Day lists the meetings of a local day from a sealed link.
func (s *Source) Day(ctx context.Context, sealed string, day time.Time, loc *time.Location) ([]Occurrence, error) {
	link, err := s.Box.Open(sealed)
	if err != nil {
		return nil, fmt.Errorf("open calendar link: %w", err)
	}
	events, err := s.read(ctx, link, loc)
	if err != nil {
		return nil, err
	}
	return OnDay(events, day, loc), nil
}

func (s *Source) read(ctx context.Context, link string, loc *time.Location) ([]Event, error) {
	text, err := s.Fetch.Fetch(ctx, link)
	if err != nil {
		return nil, err
	}
	if !strings.Contains(text, "BEGIN:VCALENDAR") {
		return nil, fmt.Errorf("%w: no VCALENDAR in the reply", ErrBadLink)
	}
	return Parse(text, loc), nil
}
