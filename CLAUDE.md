# Recall: rules for AI agents

Recall is an AI "second brain": a Telegram bot and a web app where the user drops links, notes and
voice messages; AI summarises, tags and links them, answers questions over the base (RAG), and keeps
a graph of people. Product spec (Russian): https://claude.ai/artifact/JAUQBHr9Wkgg21PuWKm3K6

## Layout

| Path                     | What lives there                                                         |
| ------------------------ | ------------------------------------------------------------------------ |
| `apps/web`               | Next.js App Router: UI and HTTP API                                      |
| `apps/bot`               | Telegram bot (grammY, webhook mode)                                      |
| `apps/worker`            | Background jobs on pg-boss: extraction, summaries, embeddings, reminders |
| `packages/db`            | Drizzle schema, migrations, repositories. The only place that writes SQL |
| `packages/ai`            | AI provider interface (OpenAI text, embeddings, speech-to-text) + fake   |
| `packages/core`          | Business logic with no transport: env, parsing, search, people graph     |
| `packages/observability` | pino logger, OpenTelemetry, Better Stack                                 |
| `go`                     | Go backend taking over bot, worker and API wave by wave (`go/README.md`) |

Apps depend on packages; packages never import apps. `core` may import `db`, `ai`, `observability`.

## Commands

- `pnpm install`, then `pnpm db:up` (Postgres 17 + pgvector in Docker), then `pnpm dev`.
- Before every commit: `pnpm lint && pnpm typecheck && pnpm test`. CI runs the same plus `pnpm build`.
- `pnpm format` fixes formatting and import order.
- Go (from `go/`): `gofmt -w . && go vet ./... && go test -p 1 ./...`; DB tests need `TEST_DATABASE_URL` and share it, hence `-p 1`.

## Rules

1. One task = one branch = one PR, under ~400 changed lines. Touch only the packages the task names.
2. TypeScript strict. No `any`, no `@ts-ignore`, no `console.*` (use the logger from `@recall/observability`).
3. Validate every boundary with Zod: env (`parseEnv` in `@recall/core`), HTTP input, Telegram updates, LLM output.
4. Every new module ships with Vitest tests next to it (`*.test.ts`). DB tests use `createTestDb()` from
   `@recall/db/testing` (in-process PGlite + pgvector, no Docker). Tests never call real AI APIs:
   use the fake provider from `@recall/ai`.
5. Every log line carries `request_id` and, where known, `user_id` / `item_id`. Errors are logged once,
   where they are handled.
6. All AI calls go through `@recall/ai` so cost lands in the `ai_calls` table.
7. Every row belongs to a user (`user_id`); every query filters by it.
8. Secrets only in env; update `.env.example` when adding a variable.
9. PR description: what changed, how to verify it, what is left. Conventional commit titles
   (`feat(bot): ...`, `fix(db): ...`).
10. When a reviewer corrects the same mistake twice, add the rule here.
