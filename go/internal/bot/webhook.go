package bot

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"io"
	"net/http"
	"time"
)

// AllowedUpdates are the update kinds the bot asks Telegram for.
var AllowedUpdates = []string{"message", "edited_message", "callback_query"}

// Webhook serves Telegram's POSTs. Requests without the secret token are refused. An
// update is handled before the 200 goes back, so a crash makes Telegram send it again;
// saving is idempotent per message, so a retry never makes a second record.
func Webhook(h *Handler, secret string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		got := r.Header.Get("X-Telegram-Bot-Api-Secret-Token")
		if secret == "" || subtle.ConstantTimeCompare([]byte(got), []byte(secret)) != 1 {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		var u Update
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&u); err != nil {
			// A malformed update will not get better on a retry.
			w.WriteHeader(http.StatusOK)
			return
		}
		// Telegram may drop the connection on a slow answer; the work still finishes.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 55*time.Second)
		defer cancel()
		h.Handle(ctx, u)
		w.WriteHeader(http.StatusOK)
	}
}
