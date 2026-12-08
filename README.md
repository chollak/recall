# Recall

Личный ИИ «второй мозг»: Telegram-бот и веб-приложение. Кидаете ссылки, заметки и голосовые,
ИИ их размечает, связывает и отвечает на вопросы по вашей базе. Отдельный слой хранит людей и
связи между ними.

ТЗ и план MVP: https://claude.ai/artifact/JAUQBHr9Wkgg21PuWKm3K6

## Быстрый старт

```bash
nvm use            # Node 22
pnpm install
cp .env.example .env
pnpm db:up         # Postgres 17 + pgvector
pnpm db:migrate
pnpm dev           # web на http://localhost:3000, бот и воркер в том же терминале
```

### Бот локально

Для локальной разработки заведите в @BotFather отдельного тестового бота и впишите его токен и
username в `.env` (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`). Без `BOT_WEBHOOK_URL` бот
работает через long polling, так что туннель не нужен. Если у токена уже стоит вебхук (это боевой
бот), локальный запуск остановится с ошибкой, чтобы не перехватить продакшен.

Демо-данные для локальной базы: `pnpm db:seed` (удалить только их: `pnpm db:seed --reset`).

Проверки: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`.

Правила для разработчиков и ИИ-агентов: [CLAUDE.md](CLAUDE.md).
