# Recall Go backend

One program (`cmd/recall`) that is taking over the bot, the background jobs and the API from
the Node apps, wave by wave (plan: Recall 2.0 doc, section «Решение 16.12»). The Next.js web
app stays. Both share one Postgres; the schema and migrations stay in `packages/db` (Drizzle).

| Path              | What lives there                                               |
| ----------------- | -------------------------------------------------------------- |
| `cmd/recall`      | `main`: config, logger, database, HTTP server, graceful stop   |
| `internal/config` | Environment, validated once at startup                         |
| `internal/logx`   | JSON logs; `request_id`, `user_id`, `item_id` from the context |
| `internal/store`  | pgx pool and SQL; every query filters by `user_id`             |
| `internal/ai`     | OpenAI (Responses, embeddings) with cost in `ai_calls`, `Fake` |

## Commands

- `go vet ./... && go test -p 1 ./...` (from `go/`; `-p 1` because packages share the test database). Database tests run when `TEST_DATABASE_URL`
  points to a migrated database (`pnpm db:up && pnpm db:migrate`), and are skipped otherwise.
- `go run ./cmd/recall` needs `DATABASE_URL`; it serves `GET /healthz` on `RECALL_HTTP_ADDR` (`:8080`).
- `docker build -t recall-go go/`

## Rules

Same as the root `CLAUDE.md`: tests never call OpenAI (use `ai.Fake`), every AI call goes
through `internal/ai`, every log line carries `request_id` (use `logx.With` + `*Context` log
methods), errors are logged once where they are handled.
