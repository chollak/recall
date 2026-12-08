# @recall/db

Схема Postgres на Drizzle, миграции и репозитории. Единственное место, где пишется SQL.

- `src/schema.ts`: все таблицы (users, items, chunks, tags, item_tags, item_links, people,
  person_edges, item_people, reminders, ai_calls). Каждая пользовательская строка привязана к `user_id`.
- `src/repositories/*`: функции доступа к данным. Каждая принимает `db` первым аргументом и
  фильтрует по `userId`.
- `drizzle/`: SQL-миграции. Генерировать: `pnpm db:generate`, применять: `pnpm db:migrate`.
- Тесты идут на PGlite (Postgres в процессе, с pgvector), Docker не нужен:
  `import { createTestDb } from "@recall/db/testing"`.
