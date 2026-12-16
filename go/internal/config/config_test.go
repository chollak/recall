package config

import (
	"strings"
	"testing"
)

func env(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func TestLoadDefaults(t *testing.T) {
	cfg, err := Load(env(map[string]string{"DATABASE_URL": "postgres://u:p@localhost:5432/recall"}))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cfg.HTTPAddr != ":8080" || cfg.LogLevel != "info" || cfg.Production {
		t.Fatalf("unexpected defaults: %+v", cfg)
	}
}

func TestLoadReportsEveryProblem(t *testing.T) {
	_, err := Load(env(map[string]string{
		"DATABASE_URL": "mysql://x",
		"LOG_LEVEL":    "loud",
		"NODE_ENV":     "production",
	}))
	if err == nil {
		t.Fatal("expected an error")
	}
	for _, want := range []string{"postgres://", "LOG_LEVEL", "OPENAI_API_KEY"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q does not mention %s", err, want)
		}
	}
}

func TestJobsNeedTheBotToken(t *testing.T) {
	_, err := Load(env(map[string]string{"DATABASE_URL": "postgres://x/y", "GO_JOBS": "reminders"}))
	if err == nil || !strings.Contains(err.Error(), "TELEGRAM_BOT_TOKEN") {
		t.Fatalf("got %v", err)
	}
}

func TestLoadRequiresDatabase(t *testing.T) {
	if _, err := Load(env(nil)); err == nil || !strings.Contains(err.Error(), "DATABASE_URL is required") {
		t.Fatalf("expected missing DATABASE_URL, got %v", err)
	}
}

func TestCredentialsKeyFallsBackToWebhookSecret(t *testing.T) {
	base := map[string]string{"DATABASE_URL": "postgres://x/y", "TELEGRAM_WEBHOOK_SECRET": "hook-secret-0123456"}
	cfg, _ := Load(env(base))
	if cfg.CredentialsKey != "hook-secret-0123456" {
		t.Errorf("got %q", cfg.CredentialsKey)
	}
	base["CREDENTIALS_KEY"] = "own-key-0123456789"
	if cfg, _ := Load(env(base)); cfg.CredentialsKey != "own-key-0123456789" {
		t.Errorf("got %q", cfg.CredentialsKey)
	}
}

func TestGoBotNeedsWebhook(t *testing.T) {
	base := map[string]string{"DATABASE_URL": "postgres://x/y", "GO_BOT": "true"}
	if _, err := Load(env(base)); err == nil || !strings.Contains(err.Error(), "BOT_WEBHOOK_URL") || !strings.Contains(err.Error(), "TELEGRAM_WEBHOOK_SECRET") {
		t.Fatalf("got %v", err)
	}
	base["BOT_WEBHOOK_URL"] = "https://recall.example/telegram/hook"
	base["TELEGRAM_WEBHOOK_SECRET"] = "s"
	base["TELEGRAM_BOT_TOKEN"] = "t"
	if cfg, err := Load(env(base)); err != nil || !cfg.GoBot {
		t.Fatalf("got %+v %v", cfg, err)
	}
}
