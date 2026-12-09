import { type AiProvider, createLiveAiProvider } from "@recall/ai";
import { credentialsSecret, envSchema, parseEnv } from "@recall/core";
import { createDb, type DbHandle, recordAiCall } from "@recall/db";
import { createLogger, type Logger } from "@recall/observability";

const webEnv = envSchema
  .pick({
    NODE_ENV: true,
    DATABASE_URL: true,
    TELEGRAM_BOT_USERNAME: true,
    TELEGRAM_WEBHOOK_SECRET: true,
    CREDENTIALS_KEY: true,
    BETTERSTACK_SOURCE_TOKEN: true,
    BETTERSTACK_INGESTING_HOST: true,
  })
  .partial({ TELEGRAM_WEBHOOK_SECRET: true });

let db: DbHandle | undefined;

export function getBotUsername(): string {
  return parseEnv(webEnv).TELEGRAM_BOT_USERNAME;
}
let logger: Logger | undefined;

/** Lazily created so `next build` never needs runtime secrets. */
export function getDb(): DbHandle {
  db ??= createDb(parseEnv(webEnv).DATABASE_URL);
  return db;
}

export function getLogger(): Logger {
  if (!logger) {
    const env = parseEnv(webEnv);
    const betterStack =
      env.BETTERSTACK_SOURCE_TOKEN && env.BETTERSTACK_INGESTING_HOST
        ? {
            sourceToken: env.BETTERSTACK_SOURCE_TOKEN,
            ingestingHost: env.BETTERSTACK_INGESTING_HOST,
          }
        : undefined;
    logger = createLogger({ service: "web", betterStack });
  }
  return logger;
}

let ai: AiProvider | undefined;

/** Search and chat need OpenAI; the rest of the site works without the key. */
export function getAi(): AiProvider {
  if (!ai) {
    const { OPENAI_API_KEY } = parseEnv(envSchema.pick({ OPENAI_API_KEY: true }));
    ai = createLiveAiProvider({
      openaiApiKey: OPENAI_API_KEY,
      recorder: (record) => recordAiCall(getDb().db, record),
      onRecordError: (err) => getLogger().warn({ err }, "failed to record AI call"),
    });
  }
  return ai;
}

/** The secret stored credentials are sealed with; null when the server has none (local dev). */
export function getCredentialsSecret(): string | null {
  return credentialsSecret(parseEnv(webEnv));
}
