// Package logx builds the JSON logger and carries request_id, user_id and item_id in the
// context, so every log line written with a context gets them without passing them around.
package logx

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"io"
	"log/slog"
	"strings"
)

type ctxKey int

const fieldsKey ctxKey = 0

// Fields are the ids every log line carries when they are known.
type Fields struct {
	RequestID string
	UserID    string
	ItemID    string
}

// New returns a JSON logger at level (debug, info, warn, error) tagged with the service name.
// Keys match the Node services' pino lines (dt, level in lower case, message), so one
// Better Stack source reads both.
func New(w io.Writer, level, service string) *slog.Logger {
	var lv slog.Level
	_ = lv.UnmarshalText([]byte(level))
	h := slog.NewJSONHandler(w, &slog.HandlerOptions{Level: lv, ReplaceAttr: nodeKeys})
	return slog.New(contextHandler{h}).With("service", service)
}

func nodeKeys(groups []string, a slog.Attr) slog.Attr {
	if len(groups) > 0 {
		return a
	}
	switch a.Key {
	case slog.TimeKey:
		a.Key = "dt"
	case slog.MessageKey:
		a.Key = "message"
	case slog.LevelKey:
		a.Value = slog.StringValue(strings.ToLower(a.Value.String()))
	}
	return a
}

// NewRequestID returns 16 random hex characters.
func NewRequestID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// With returns ctx carrying f merged over the fields already in it; empty values keep the old ones.
func With(ctx context.Context, f Fields) context.Context {
	old := FromContext(ctx)
	if f.RequestID == "" {
		f.RequestID = old.RequestID
	}
	if f.UserID == "" {
		f.UserID = old.UserID
	}
	if f.ItemID == "" {
		f.ItemID = old.ItemID
	}
	return context.WithValue(ctx, fieldsKey, f)
}

// FromContext returns the fields stored by With, or zero values.
func FromContext(ctx context.Context) Fields {
	f, _ := ctx.Value(fieldsKey).(Fields)
	return f
}

type contextHandler struct{ slog.Handler }

func (h contextHandler) Handle(ctx context.Context, r slog.Record) error {
	f := FromContext(ctx)
	if f.RequestID != "" {
		r.AddAttrs(slog.String("request_id", f.RequestID))
	}
	if f.UserID != "" {
		r.AddAttrs(slog.String("user_id", f.UserID))
	}
	if f.ItemID != "" {
		r.AddAttrs(slog.String("item_id", f.ItemID))
	}
	return h.Handler.Handle(ctx, r)
}

func (h contextHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	return contextHandler{h.Handler.WithAttrs(attrs)}
}

func (h contextHandler) WithGroup(name string) slog.Handler {
	return contextHandler{h.Handler.WithGroup(name)}
}
