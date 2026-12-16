package logx

import (
	"bytes"
	"context"
	"encoding/json"
	"testing"
)

func TestContextFieldsLandOnEveryLine(t *testing.T) {
	var buf bytes.Buffer
	log := New(&buf, "info", "test")
	ctx := With(context.Background(), Fields{RequestID: "r1", UserID: "u1"})
	ctx = With(ctx, Fields{ItemID: "i1"})
	log.InfoContext(ctx, "hello", "n", 2)
	log.DebugContext(ctx, "hidden")

	var line map[string]any
	if err := json.Unmarshal(bytes.TrimSpace(buf.Bytes()), &line); err != nil {
		t.Fatalf("one JSON line expected, got %q: %v", buf.String(), err)
	}
	for k, want := range map[string]any{"request_id": "r1", "user_id": "u1", "item_id": "i1", "service": "test", "message": "hello"} {
		if line[k] != want {
			t.Errorf("%s = %v, want %v", k, line[k], want)
		}
	}
}

func TestNewRequestIDIsRandomHex(t *testing.T) {
	a, b := NewRequestID(), NewRequestID()
	if len(a) != 16 || a == b {
		t.Fatalf("bad ids %q %q", a, b)
	}
}
