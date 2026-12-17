// Command recall is the Go backend of Recall: one program that will run the bot, the
// background jobs and the API. It serves /healthz and runs the background jobs named in
// GO_JOBS (the Node worker skips the same names); the rest moves over wave by wave.
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/chollak/recall/go/internal/ai"
	"github.com/chollak/recall/go/internal/api"
	"github.com/chollak/recall/go/internal/bot"
	"github.com/chollak/recall/go/internal/calendar"
	"github.com/chollak/recall/go/internal/chat"
	"github.com/chollak/recall/go/internal/config"
	"github.com/chollak/recall/go/internal/contacts"
	"github.com/chollak/recall/go/internal/extract"
	"github.com/chollak/recall/go/internal/jobs"
	"github.com/chollak/recall/go/internal/logx"
	"github.com/chollak/recall/go/internal/mcp"
	"github.com/chollak/recall/go/internal/store"
	"github.com/chollak/recall/go/internal/telegram"
	"github.com/jackc/pgx/v5/pgxpool"

	// Users' time zones must resolve in the distroless image, which has no zoneinfo.
	_ "time/tzdata"
)

func main() {
	if err := run(); err != nil {
		slog.Error("recall stopped", "err", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		return err
	}
	var out io.Writer = os.Stdout
	if cfg.Production && cfg.BetterStackToken != "" && cfg.BetterStackHost != "" {
		shipper := logx.NewShipper(cfg.BetterStackHost, cfg.BetterStackToken, func(err error) {
			// Not through slog: a failing shipper must not feed itself.
			fmt.Fprintf(os.Stderr, "log shipping: %v\n", err)
		})
		defer func() {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			shipper.Close(ctx)
		}()
		out = io.MultiWriter(os.Stdout, shipper)
	}
	log := logx.New(out, cfg.LogLevel, "recall-go")
	slog.SetDefault(log)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	enabled, err := jobs.ParseEnabled(cfg.GoJobs)
	if err != nil {
		return err
	}
	db, err := store.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer db.Close()

	provider := ai.NewOpenAI(cfg.OpenAIKey,
		func(ctx context.Context, u ai.Usage) error {
			return store.RecordAICall(ctx, db, store.AICall(u))
		},
		func(err error) { log.Warn("ai call not recorded", "err", err) },
	)
	var box *contacts.SecretBox
	if cfg.CredentialsKey != "" {
		if box, err = contacts.NewSecretBox(cfg.CredentialsKey); err != nil {
			return fmt.Errorf("credentials key: %w", err)
		}
	}
	// The calendar link is a secret like the iCloud password: without the key it stays off.
	var cal *calendar.Source
	if box != nil {
		cal = &calendar.Source{Box: box, Fetch: extract.NewFetcher(false)}
	}
	tg := telegram.New(cfg.TelegramToken)
	list := buildJobs(enabled, db, provider, tg, box, cal, log)
	if cfg.HeartbeatURL != "" {
		list = append(list, jobs.Heartbeat(cfg.HeartbeatURL, nil))
	}
	if len(list) > 0 {
		log.Info("jobs enabled", "jobs", cfg.GoJobs)
		go jobs.Loop(ctx, log, time.Minute, list)
	}
	// New records are picked up within seconds: people wait for the bot's "saved" reply,
	// and the thoughts offer should follow it while the record is still on their mind.
	if list := fastJobs(enabled, db, provider, tg, log); len(list) > 0 {
		go jobs.Loop(ctx, log, 5*time.Second, list)
	}

	mux := routes(db, log)
	// Other AI apps read the base here, on the same public address as the webhook.
	mux.Handle("/mcp", &mcp.Server{DB: db, AI: provider, Log: log, Tools: chat.Tools, Now: time.Now})
	if cfg.GoBot {
		path, err := webhookPath(cfg.BotWebhookURL)
		if err != nil {
			return err
		}
		h := &bot.Handler{DB: db, API: tg, Log: log, Ask: asker(db, provider, log), MCPURL: mcpURL(cfg.BotWebhookURL), Calendar: cal}
		mux.Handle("POST "+path, bot.Webhook(h, cfg.WebhookSecret))
		// Registering again is harmless; it moves the webhook here if the Node bot had it.
		if err := tg.SetWebhook(ctx, cfg.BotWebhookURL, cfg.WebhookSecret, bot.AllowedUpdates); err != nil {
			return fmt.Errorf("set webhook: %w", err)
		}
		log.Info("bot webhook listening", "path", path)
	}
	srv := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
	}
	errs := make(chan error, 2)
	go func() { errs <- srv.ListenAndServe() }()
	log.Info("recall started", "addr", cfg.HTTPAddr)
	// The web app's AI calls come here, so only this program holds the OpenAI key.
	var internal *http.Server
	if cfg.CredentialsKey != "" {
		webAPI := &api.Server{DB: db, AI: provider, Log: log, Token: api.Token(cfg.CredentialsKey), Now: time.Now}
		internal = &http.Server{Addr: cfg.InternalAddr, Handler: webAPI.Handler(), ReadHeaderTimeout: 10 * time.Second}
		go func() { errs <- internal.ListenAndServe() }()
		log.Info("internal api listening", "addr", cfg.InternalAddr)
	}

	select {
	case <-ctx.Done():
	case err := <-errs:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	}
	log.Info("recall stopping")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if internal != nil {
		_ = internal.Shutdown(shutdownCtx)
	}
	return srv.Shutdown(shutdownCtx)
}

// buildJobs returns the enabled jobs wired to their dependencies.
// The contacts sync needs the credentials key; without one it stays off, as in Node.
func buildJobs(enabled map[string]bool, db *pgxpool.Pool, p ai.Provider, tg jobs.Sender, box *contacts.SecretBox, cal *calendar.Source, log *slog.Logger) []jobs.Job {
	var list []jobs.Job
	if enabled["contacts"] && box == nil {
		log.Warn("contacts job needs CREDENTIALS_KEY; it stays off")
	}
	if enabled["contacts"] && box != nil {
		fetch := contacts.NewICloud().Fetch
		list = append(list, jobs.Job{Name: "contacts", Run: func(ctx context.Context, now time.Time) (int, error) {
			return jobs.SyncDueContacts(ctx, db, box, fetch, log, now)
		}})
	}
	if enabled["brief"] {
		list = append(list, jobs.Job{Name: "brief", Run: func(ctx context.Context, now time.Time) (int, error) {
			return jobs.SendMorningBriefs(ctx, db, p, tg, cal, log, now)
		}})
	}
	if enabled["digest"] {
		list = append(list, jobs.Job{Name: "digest", Run: func(ctx context.Context, now time.Time) (int, error) {
			return jobs.SendWeeklyDigests(ctx, db, p, tg, log, now)
		}})
	}
	if enabled["profile"] {
		list = append(list, jobs.Job{Name: "profile", Run: func(ctx context.Context, now time.Time) (int, error) {
			return jobs.RefreshProfiles(ctx, db, p, log, now)
		}})
	}
	if enabled["index"] {
		deps := jobs.ItemDeps{DB: db, AI: p, Log: log}
		list = append(list, jobs.Job{Name: "index", Run: func(ctx context.Context, now time.Time) (int, error) {
			return jobs.IndexBackfill(ctx, deps, now)
		}})
	}
	if enabled["eval"] {
		list = append(list, jobs.Job{Name: "eval", Run: func(ctx context.Context, now time.Time) (int, error) {
			return jobs.RunSearchEval(ctx, db, p, log, now)
		}})
	}
	if enabled["people"] {
		list = append(list, jobs.Job{Name: "people", Run: func(ctx context.Context, now time.Time) (int, error) {
			return jobs.MergePeople(ctx, db, log, now)
		}})
	}
	if enabled["reminders"] {
		list = append(list, jobs.Job{Name: "reminders", Run: func(ctx context.Context, now time.Time) (int, error) {
			return jobs.DeliverReminders(ctx, db, tg, log, now)
		}})
	}
	return list
}

// fastJobs run every few seconds: record processing, thoughts and topic pages.
func fastJobs(enabled map[string]bool, db *pgxpool.Pool, p ai.Provider, tg *telegram.Client, log *slog.Logger) []jobs.Job {
	var list []jobs.Job
	if enabled["items"] {
		deps := jobs.ItemDeps{DB: db, AI: p, Pages: extract.NewFetcher(false), Bot: tg, Log: log}
		list = append(list, jobs.Job{Name: "items", Run: func(ctx context.Context, now time.Time) (int, error) {
			return jobs.ProcessItems(ctx, deps, now)
		}})
	}
	if enabled["thoughts"] {
		list = append(list, jobs.Job{Name: "thoughts", Run: (&jobs.Thoughts{DB: db, AI: p, Bot: tg, Log: log}).Run})
	}
	if enabled["topics"] {
		list = append(list, jobs.Job{Name: "topics", Run: (&jobs.Topics{DB: db, AI: p, Log: log}).Run})
	}
	return list
}

// routes is the HTTP surface: health now, the bot webhook and API later.
func routes(db *pgxpool.Pool, log *slog.Logger) *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := db.Ping(ctx); err != nil {
			log.WarnContext(logx.With(ctx, logx.Fields{RequestID: logx.NewRequestID()}), "health check: database down", "err", err)
			http.Error(w, "database unavailable", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	})
	return mux
}

// asker answers questions in the bot with the agent, under the same hourly caps as the web.
func asker(db *pgxpool.Pool, p ai.Provider, log *slog.Logger) bot.Asker {
	return func(ctx context.Context, userID, question string) (string, error) {
		wait, err := chat.RetryAfter(ctx, db, userID, time.Now())
		if err != nil {
			return "", err
		}
		if wait > 0 {
			return chat.LimitMessage(wait), nil
		}
		a, err := chat.AskAgent(ctx, db, p, log, userID, question, time.Now())
		if err != nil {
			return "", err
		}
		return chat.Format(a), nil
	}
}

// webhookPath is the path part of the webhook URL, where Telegram POSTs updates.
// mcpURL is the MCP endpoint on the webhook's public host.
func mcpURL(webhook string) string {
	u, err := url.Parse(webhook)
	if err != nil || u.Host == "" {
		return ""
	}
	return u.Scheme + "://" + u.Host + "/mcp"
}

func webhookPath(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil {
		return "", fmt.Errorf("BOT_WEBHOOK_URL: %w", err)
	}
	return u.Path, nil
}
