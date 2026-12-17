// Package api is the internal HTTP API the Next.js web app calls for AI work, so that only
// this program holds the OpenAI key and every model call is recorded in one place. It
// listens on its own address, which is not published outside the compose network, and
// every request carries a token derived from CREDENTIALS_KEY, which both programs have.
package api

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/chat"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	maxQuestion = 2000 // characters
	maxBody     = 64 << 10
	maxTexts    = 16
	maxText     = 8000
)

// Token is the bearer token both sides derive from the shared credentials key; the web
// app computes it the same way (apps/web/src/server/recall-go.ts).
func Token(credentialsKey string) string {
	m := hmac.New(sha256.New, []byte(credentialsKey))
	m.Write([]byte("recall-internal-api"))
	return hex.EncodeToString(m.Sum(nil))
}

// Server answers the web app's AI requests.
type Server struct {
	DB    *pgxpool.Pool
	AI    ai.Provider
	Log   *slog.Logger
	Token string
	Now   func() time.Time
}

// Handler routes the internal API behind the token check.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /internal/ask", s.ask)
	mux.HandleFunc("POST /internal/embed", s.embed)
	mux.HandleFunc("POST /internal/undo", s.undo)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		if s.Token == "" || subtle.ConstantTimeCompare([]byte(got), []byte(s.Token)) != 1 {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		id := r.Header.Get("X-Request-Id")
		if !requestID.MatchString(id) {
			id = logx.NewRequestID()
		}
		r.Body = http.MaxBytesReader(w, r.Body, maxBody)
		mux.ServeHTTP(w, r.WithContext(logx.With(r.Context(), logx.Fields{RequestID: id})))
	})
}

var (
	uuidRe    = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	requestID = regexp.MustCompile(`^[A-Za-z0-9-]{8,64}$`)
)

type citation struct {
	N      int    `json:"n"`
	ItemID string `json:"itemId"`
	Title  string `json:"title"`
	URL    string `json:"url,omitempty"`
	Quote  string `json:"quote,omitempty"`
}

type askReply struct {
	Answer    string     `json:"answer"`
	Citations []citation `json:"citations"`
	Related   []citation `json:"related"`
	Topics    []string   `json:"topics"`
}

func (s *Server) ask(w http.ResponseWriter, r *http.Request) {
	var in struct {
		UserID   string `json:"userId"`
		Question string `json:"question"`
	}
	if !decode(w, r, &in) || !validUser(w, in.UserID) {
		return
	}
	q := strings.TrimSpace(in.Question)
	if q == "" || utf8.RuneCountInString(q) > maxQuestion {
		http.Error(w, "question must be 1–2000 characters", http.StatusBadRequest)
		return
	}
	ctx := logx.With(r.Context(), logx.Fields{UserID: in.UserID})
	now := s.Now()
	wait, err := chat.RetryAfter(ctx, s.DB, in.UserID, now)
	if err != nil {
		s.fail(w, r.WithContext(ctx), "ask limit check failed", err)
		return
	}
	if wait > 0 {
		writeJSON(w, http.StatusTooManyRequests, map[string]int{"retryAfterMinutes": wait})
		return
	}
	a, err := chat.AskAgent(ctx, s.DB, s.AI, s.Log, in.UserID, q, now)
	if err != nil {
		s.fail(w, r.WithContext(ctx), "web question not answered", err)
		return
	}
	writeJSON(w, http.StatusOK, askReply{Answer: a.Text, Citations: citations(a.Citations), Related: citations(a.Related), Topics: nonNil(a.Topics)})
}

// embedPurposes are the calls the web app may make; each lands in ai_calls under its name.
var embedPurposes = map[string]bool{"search_query": true}

func (s *Server) embed(w http.ResponseWriter, r *http.Request) {
	var in struct {
		UserID  string   `json:"userId"`
		Purpose string   `json:"purpose"`
		Texts   []string `json:"texts"`
	}
	if !decode(w, r, &in) || !validUser(w, in.UserID) {
		return
	}
	if !embedPurposes[in.Purpose] || len(in.Texts) == 0 || len(in.Texts) > maxTexts {
		http.Error(w, "unknown purpose or bad texts", http.StatusBadRequest)
		return
	}
	for _, t := range in.Texts {
		if strings.TrimSpace(t) == "" || utf8.RuneCountInString(t) > maxText {
			http.Error(w, "bad text", http.StatusBadRequest)
			return
		}
	}
	ctx := logx.With(r.Context(), logx.Fields{UserID: in.UserID})
	vecs, err := s.AI.Embed(ctx, ai.Call{Purpose: in.Purpose, UserID: in.UserID}, in.Texts)
	if err != nil {
		s.fail(w, r.WithContext(ctx), "web embedding failed", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string][][]float32{"embeddings": vecs})
}

// undo reverses one of the AI's own actions from the web «Что я сделал сам» list, as the
// bot's «Отменить» button does.
func (s *Server) undo(w http.ResponseWriter, r *http.Request) {
	var in struct {
		UserID   string `json:"userId"`
		ActionID string `json:"actionId"`
	}
	if !decode(w, r, &in) || !validUser(w, in.UserID) {
		return
	}
	if !uuidRe.MatchString(in.ActionID) {
		http.Error(w, "bad actionId", http.StatusBadRequest)
		return
	}
	ctx := logx.With(r.Context(), logx.Fields{UserID: in.UserID})
	summary, err := store.UndoAction(ctx, s.DB, in.UserID, in.ActionID)
	switch {
	case err == nil:
		s.Log.InfoContext(ctx, "ai action undone from the web", "action_id", in.ActionID)
		writeJSON(w, http.StatusOK, map[string]string{"summary": summary})
	case errors.Is(err, store.ErrChangedSince):
		writeJSON(w, http.StatusConflict, map[string]string{"error": "Страница уже изменилась после этого, отменить нельзя."})
	case errors.Is(err, store.ErrNothingToUndo):
		exists, xerr := store.ActionExists(ctx, s.DB, in.UserID, in.ActionID)
		if xerr != nil {
			s.fail(w, r.WithContext(ctx), "undo lookup failed", xerr)
			return
		}
		if !exists {
			http.Error(w, "no such action", http.StatusNotFound)
			return
		}
		writeJSON(w, http.StatusConflict, map[string]string{"error": "Это уже отменено."})
	default:
		s.fail(w, r.WithContext(ctx), "undo failed", err)
	}
}

func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return false
	}
	return true
}

func validUser(w http.ResponseWriter, id string) bool {
	if !uuidRe.MatchString(id) {
		http.Error(w, "bad userId", http.StatusBadRequest)
		return false
	}
	return true
}

// fail logs the error once, here where it is handled, and tells the web app to show its
// own "try again" text.
func (s *Server) fail(w http.ResponseWriter, r *http.Request, msg string, err error) {
	status := http.StatusBadGateway
	if errors.Is(r.Context().Err(), context.Canceled) {
		status = 499
	}
	s.Log.ErrorContext(r.Context(), msg, "err", err)
	http.Error(w, "ai unavailable", status)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func citations(cs []chat.Citation) []citation {
	out := make([]citation, len(cs))
	for i, c := range cs {
		out[i] = citation{N: c.N, ItemID: c.ItemID, Title: c.Title, URL: c.URL, Quote: c.Quote}
	}
	return out
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}
