package jobs

import (
	"sync"
	"time"
)

// retryBook remembers records whose step failed, so a polling job waits before trying one
// again and gives up after a few attempts instead of paying for the same failure forever.
// It lives in memory: a restart simply grants a fresh set of attempts.
type retryBook struct {
	mu       sync.Mutex
	failures map[string]failure
}

type failure struct {
	count int
	at    time.Time
}

// waiting lists ids that failed less than after ago.
func (b *retryBook) waiting(now time.Time, after time.Duration) []string {
	b.mu.Lock()
	defer b.mu.Unlock()
	var ids []string
	for id, f := range b.failures {
		if now.Sub(f.at) < after {
			ids = append(ids, id)
		}
	}
	return ids
}

// fail counts a failure and reports whether that was the last of attempts.
func (b *retryBook) fail(id string, now time.Time, attempts int) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.failures == nil {
		b.failures = map[string]failure{}
	}
	f := b.failures[id]
	f.count++
	f.at = now
	if f.count >= attempts {
		delete(b.failures, id)
		return true
	}
	b.failures[id] = f
	return false
}

func (b *retryBook) forget(id string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	delete(b.failures, id)
}
