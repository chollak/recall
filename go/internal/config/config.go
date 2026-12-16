// Package config reads and validates the environment once at startup.
package config

import (
	"errors"
	"fmt"
	"net/url"
	"strings"
)

// Config is everything the Go backend reads from the environment.
type Config struct {
	// DatabaseURL is the Postgres connection string shared with the web app.
	DatabaseURL string
	// OpenAIKey is empty in tests and local runs without AI; AI work is then skipped.
	OpenAIKey string
	// HTTPAddr is where the health and API server listens.
	HTTPAddr string
	// LogLevel is debug, info, warn or error.
	LogLevel string
	// Production turns on production-only behaviour (log shipping, webhooks).
	Production bool
	// TelegramToken lets jobs message users; required when any job is enabled.
	TelegramToken string
	// GoJobs is the raw GO_JOBS list; package jobs validates the names.
	GoJobs string
	// CredentialsKey seals stored app passwords: CREDENTIALS_KEY, else
	// TELEGRAM_WEBHOOK_SECRET, like credentialsSecret in packages/core. Empty: no contacts sync.
	CredentialsKey string
	// BetterStackToken and BetterStackHost ship logs to Better Stack in production, the
	// same source the Node services use. Either empty: stdout only.
	BetterStackToken, BetterStackHost string
	// Bot: with GoBot set, the Go backend serves the Telegram webhook at BotWebhookURL's
	// path and registers it with Telegram; otherwise the Node bot does.
	GoBot                        bool
	BotWebhookURL, WebhookSecret string
	// HeartbeatURL is pinged after every pass of the minute jobs; silence opens an incident.
	HeartbeatURL string
	// InternalAddr is where the internal API for the web app listens (package api). It must
	// not be published outside the compose network; it is off without a CredentialsKey.
	InternalAddr string
}

// Load builds a Config from getenv (os.Getenv in main, a map in tests) and reports every
// problem at once, so a broken deploy shows all missing variables in one log line.
func Load(getenv func(string) string) (Config, error) {
	cfg := Config{
		DatabaseURL: strings.TrimSpace(getenv("DATABASE_URL")),
		OpenAIKey:   strings.TrimSpace(getenv("OPENAI_API_KEY")),
		HTTPAddr:    orDefault(getenv("RECALL_HTTP_ADDR"), ":8080"),
		LogLevel:    strings.ToLower(orDefault(getenv("LOG_LEVEL"), "info")),
		Production:  getenv("NODE_ENV") == "production" || getenv("RECALL_ENV") == "production",

		TelegramToken: strings.TrimSpace(getenv("TELEGRAM_BOT_TOKEN")),
		GoJobs:        strings.TrimSpace(getenv("GO_JOBS")),
	}
	cfg.BetterStackToken = strings.TrimSpace(getenv("BETTERSTACK_SOURCE_TOKEN"))
	cfg.BetterStackHost = strings.TrimSpace(getenv("BETTERSTACK_INGESTING_HOST"))
	cfg.GoBot = getenv("GO_BOT") == "true"
	cfg.BotWebhookURL = strings.TrimSpace(getenv("BOT_WEBHOOK_URL"))
	cfg.WebhookSecret = strings.TrimSpace(getenv("TELEGRAM_WEBHOOK_SECRET"))
	cfg.HeartbeatURL = strings.TrimSpace(getenv("BETTERSTACK_HEARTBEAT_URL"))
	cfg.InternalAddr = orDefault(getenv("RECALL_INTERNAL_ADDR"), ":8081")
	cfg.CredentialsKey = orDefault(getenv("CREDENTIALS_KEY"), getenv("TELEGRAM_WEBHOOK_SECRET"))
	var problems []error
	if cfg.DatabaseURL == "" {
		problems = append(problems, errors.New("DATABASE_URL is required"))
	} else if u, err := url.Parse(cfg.DatabaseURL); err != nil || (u.Scheme != "postgres" && u.Scheme != "postgresql") {
		problems = append(problems, errors.New("DATABASE_URL must be a postgres:// URL"))
	}
	switch cfg.LogLevel {
	case "debug", "info", "warn", "error":
	default:
		problems = append(problems, fmt.Errorf("LOG_LEVEL %q is not one of debug, info, warn, error", cfg.LogLevel))
	}
	if cfg.Production && cfg.OpenAIKey == "" {
		problems = append(problems, errors.New("OPENAI_API_KEY is required in production"))
	}
	if cfg.GoJobs != "" && cfg.TelegramToken == "" {
		problems = append(problems, errors.New("TELEGRAM_BOT_TOKEN is required when GO_JOBS is set"))
	}
	if cfg.GoBot {
		if u, err := url.Parse(cfg.BotWebhookURL); err != nil || u.Scheme != "https" || u.Path == "" {
			problems = append(problems, errors.New("GO_BOT needs BOT_WEBHOOK_URL, an https:// URL with a path"))
		}
		if cfg.WebhookSecret == "" || cfg.TelegramToken == "" {
			problems = append(problems, errors.New("GO_BOT needs TELEGRAM_WEBHOOK_SECRET and TELEGRAM_BOT_TOKEN"))
		}
	}
	if len(problems) > 0 {
		return Config{}, fmt.Errorf("invalid environment: %w", errors.Join(problems...))
	}
	return cfg, nil
}

func orDefault(v, fallback string) string {
	if v = strings.TrimSpace(v); v != "" {
		return v
	}
	return fallback
}
