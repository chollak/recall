// Package jobs holds the background work moving over from the Node worker. Each job has a
// name; GO_JOBS lists the ones this program runs, and the Node worker skips the same names,
// so a job is switched over (or back) by changing one variable.
package jobs

import (
	"context"
	"log/slog"
	"sort"
	"strings"
	"time"

	"github.com/chollak/recall/go/internal/logx"
)

// Job is one unit of periodic work. It returns how many things it did, for the log.
type Job struct {
	Name string
	Run  func(ctx context.Context, now time.Time) (int, error)
}

// Known lists the job names Go can run; GO_JOBS values outside it are rejected at startup.
var Known = []string{"brief", "contacts", "digest", "eval", "index", "items", "people", "profile", "reminders", "thoughts", "topics"}

// ParseEnabled reads GO_JOBS ("reminders,brief"). Unknown names are an error, so a typo
// never silently leaves a job running nowhere.
func ParseEnabled(value string) (map[string]bool, error) {
	enabled := map[string]bool{}
	for _, name := range strings.Split(value, ",") {
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		if !contains(Known, name) {
			return nil, &UnknownJobError{Name: name}
		}
		enabled[name] = true
	}
	return enabled, nil
}

// UnknownJobError names a GO_JOBS entry Go does not have.
type UnknownJobError struct{ Name string }

func (e *UnknownJobError) Error() string {
	return "GO_JOBS: unknown job " + e.Name + " (known: " + strings.Join(Known, ", ") + ")"
}

// Loop runs the jobs every interval until ctx ends. Each pass gets its own request_id; a
// failing job is logged and does not stop the others.
func Loop(ctx context.Context, log *slog.Logger, interval time.Duration, list []Job) {
	sort.Slice(list, func(i, j int) bool { return list[i].Name < list[j].Name })
	tick := time.NewTicker(interval)
	defer tick.Stop()
	for {
		RunOnce(ctx, log, list, time.Now())
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// RunOnce runs every job once.
func RunOnce(ctx context.Context, log *slog.Logger, list []Job, now time.Time) {
	for _, job := range list {
		jctx := logx.With(ctx, logx.Fields{RequestID: logx.NewRequestID()})
		n, err := job.Run(jctx, now)
		if err != nil {
			log.ErrorContext(jctx, "job failed", "job", job.Name, "err", err)
			continue
		}
		if n > 0 {
			log.InfoContext(jctx, "job done", "job", job.Name, "count", n)
		}
	}
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}
