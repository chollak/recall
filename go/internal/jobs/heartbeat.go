package jobs

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	neturl "net/url"
	"time"
)

// Heartbeat pings a Better Stack heartbeat URL on every pass of its loop: silence longer
// than the heartbeat's period plus grace opens an incident (the backend is down or stuck).
// It replaces the Node worker's ping after each sweep. A failed ping is only logged.
func Heartbeat(url string, client *http.Client) Job {
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	return Job{Name: "heartbeat", Run: func(ctx context.Context, _ time.Time) (int, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err != nil {
			return 0, fmt.Errorf("heartbeat: %w", err)
		}
		res, err := client.Do(req)
		if err != nil {
			// The URL carries a secret token; keep it out of the log.
			return 0, fmt.Errorf("heartbeat ping failed: %w", unwrapURL(err))
		}
		_ = res.Body.Close()
		if res.StatusCode >= 300 {
			return 0, fmt.Errorf("heartbeat http %d", res.StatusCode)
		}
		return 0, nil
	}}
}

// unwrapURL drops the request URL that net/http puts into its errors.
func unwrapURL(err error) error {
	var u *neturl.Error
	if errors.As(err, &u) {
		return u.Err
	}
	return err
}
