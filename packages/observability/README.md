# @recall/observability

Логи и контекст запроса для всех приложений.

- `createLogger({ service })`: pino, JSON-строки, ISO-время, имя уровня, скрытие секретов.
  С `betterStack: { sourceToken, ingestingHost }` логи дополнительно уходят в Better Stack.
- `runWithContext({ requestId, userId })` и `withContextFields({ itemId })`: каждая строка лога
  внутри получает `request_id`, `user_id`, `item_id` без ручной передачи.
- Ошибки логируются как `logger.error({ err }, "что делали")`, один раз, там, где обработаны.
