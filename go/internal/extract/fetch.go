package extract

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"syscall"
	"time"
)

const (
	maxPageBytes = 2 << 20
	fetchTimeout = 10 * time.Second
)

// ErrFetch wraps every reason a page could not be read.
var ErrFetch = errors.New("fetch page")

var textTypes = regexp.MustCompile(`text/html|application/xhtml|text/plain|text/markdown|text/calendar`)

// Fetcher downloads HTML pages and text files with a timeout, a size cap and no access to
// private networks: the check runs on the address actually dialled, so DNS that points a
// public name at 10.0.0.1 is refused too.
type Fetcher struct {
	client       *http.Client
	allowPrivate bool
}

// NewFetcher returns a Fetcher; allowPrivate is for tests against httptest servers.
func NewFetcher(allowPrivate bool) *Fetcher {
	dialer := &net.Dialer{Timeout: fetchTimeout}
	if !allowPrivate {
		dialer.Control = func(_, address string, _ syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return err
			}
			if ip := net.ParseIP(host); ip == nil || isPrivate(ip) {
				return fmt.Errorf("%w: refused address %s", ErrFetch, host)
			}
			return nil
		}
	}
	// No proxy: the address check must see the real destination.
	transport := &http.Transport{DialContext: dialer.DialContext,
		TLSHandshakeTimeout: fetchTimeout, ResponseHeaderTimeout: fetchTimeout}
	return &Fetcher{client: &http.Client{Transport: transport, Timeout: fetchTimeout + 5*time.Second}, allowPrivate: allowPrivate}
}

// Tailscale (the server's tailnet) and "this network" are as private as 10/8.
var extraPrivate = []*net.IPNet{mustCIDR("100.64.0.0/10"), mustCIDR("0.0.0.0/8")}

func mustCIDR(s string) *net.IPNet {
	_, n, err := net.ParseCIDR(s)
	if err != nil {
		panic(err)
	}
	return n
}

func isPrivate(ip net.IP) bool {
	for _, n := range extraPrivate {
		if n.Contains(ip) {
			return true
		}
	}
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() ||
		ip.IsUnspecified() || ip.IsMulticast()
}

func refusedHost(host string) bool {
	h := strings.ToLower(strings.Trim(host, "[]"))
	if h == "localhost" || strings.HasSuffix(h, ".localhost") || strings.HasSuffix(h, ".internal") {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && isPrivate(ip)
}

// Fetch returns the page body as text.
func (f *Fetcher) Fetch(ctx context.Context, raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", fmt.Errorf("%w: invalid url", ErrFetch)
	}
	if !f.allowPrivate && refusedHost(u.Hostname()) {
		return "", fmt.Errorf("%w: refused url %s://%s", ErrFetch, u.Scheme, u.Host)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrFetch, err)
	}
	req.Header.Set("User-Agent", "RecallBot/0.1 (+personal knowledge base)")
	req.Header.Set("Accept", "text/html, text/markdown, text/plain;q=0.9")
	resp, err := f.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrFetch, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return "", fmt.Errorf("%w: http %d", ErrFetch, resp.StatusCode)
	}
	if ct := resp.Header.Get("Content-Type"); !textTypes.MatchString(ct) {
		return "", fmt.Errorf("%w: unsupported content-type %q", ErrFetch, ct)
	}
	if resp.ContentLength > maxPageBytes {
		return "", fmt.Errorf("%w: page too large", ErrFetch)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxPageBytes+1))
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrFetch, err)
	}
	if len(body) > maxPageBytes {
		return "", fmt.Errorf("%w: page too large", ErrFetch)
	}
	return strings.ToValidUTF8(string(body), "\uFFFD"), nil
}
