package logx

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"sync"
	"time"
)

// Shipper is an io.Writer that sends JSON log lines to Better Stack in batches, next to
// stdout. Logging never waits on the network: when the buffer is full, lines are dropped
// and counted.
type Shipper struct {
	url, token string
	client     *http.Client
	lines      chan []byte
	done       chan struct{}
	onErr      func(error)
	mu         sync.Mutex
	dropped    int
	closeOnce  sync.Once
}

const (
	shipBatch    = 100
	shipInterval = 2 * time.Second
	shipBuffer   = 2000
)

// NewShipper starts the sender for https://host with the source token.
func NewShipper(host, token string, onErr func(error)) *Shipper {
	return newShipper("https://"+host, token, &http.Client{Timeout: 10 * time.Second}, onErr)
}

func newShipper(url, token string, client *http.Client, onErr func(error)) *Shipper {
	s := &Shipper{url: url, token: token, client: client,
		lines: make(chan []byte, shipBuffer), done: make(chan struct{}), onErr: onErr}
	go s.run()
	return s
}

// Write queues one JSON line (slog writes one per call).
func (s *Shipper) Write(p []byte) (int, error) {
	line := bytes.TrimSpace(p)
	if len(line) == 0 {
		return len(p), nil
	}
	select {
	case s.lines <- append([]byte(nil), line...):
	default:
		s.mu.Lock()
		s.dropped++
		s.mu.Unlock()
	}
	return len(p), nil
}

// Close sends what is queued, waiting at most until ctx ends.
func (s *Shipper) Close(ctx context.Context) {
	s.closeOnce.Do(func() { close(s.lines) })
	select {
	case <-s.done:
	case <-ctx.Done():
	}
}

func (s *Shipper) run() {
	defer close(s.done)
	tick := time.NewTicker(shipInterval)
	defer tick.Stop()
	var batch [][]byte
	flush := func() {
		if len(batch) > 0 {
			s.send(batch)
			batch = nil
		}
	}
	for {
		select {
		case line, ok := <-s.lines:
			if !ok {
				flush()
				return
			}
			batch = append(batch, line)
			if len(batch) >= shipBatch {
				flush()
			}
		case <-tick.C:
			flush()
		}
	}
}

func (s *Shipper) send(batch [][]byte) {
	body := append([]byte{'['}, bytes.Join(batch, []byte{','})...)
	body = append(body, ']')
	req, err := http.NewRequest(http.MethodPost, s.url, bytes.NewReader(body))
	if err != nil {
		s.report(err)
		return
	}
	req.Header.Set("Authorization", "Bearer "+s.token)
	req.Header.Set("Content-Type", "application/json")
	res, err := s.client.Do(req)
	if err != nil {
		s.report(err)
		return
	}
	res.Body.Close()
	if res.StatusCode >= 300 {
		s.report(fmt.Errorf("better stack answered %d", res.StatusCode))
	}
	s.mu.Lock()
	dropped := s.dropped
	s.dropped = 0
	s.mu.Unlock()
	if dropped > 0 {
		s.report(fmt.Errorf("%d log lines dropped: buffer full", dropped))
	}
}

func (s *Shipper) report(err error) {
	if s.onErr != nil {
		s.onErr(err)
	}
}
