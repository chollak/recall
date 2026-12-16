import type { AiProvider } from "@recall/ai";
import { credentialsSecret, envSchema, parseEnv } from "@recall/core";
import { createDb, type DbHandle } from "@recall/db";
import { createLogger, type Logger } from "@recall/observability";
import { type RecallGo, recallGoAi } from "./recall-go";

const webEnv = envSchema
  .pick({
    NODE_ENV: true,
    DATABASE_URL: true,
    TELEGRAM_BOT_USERNAME: true,
    TELEGRAM_WEBHOOK_SECRET: true,
    CREDENTIALS_KEY: true,
    BETTERSTACK_SOURCE_TOKEN: true,
    BETTERSTACK_INGESTING_HOST: true,
    RECALL_GO_URL: true,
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

/**
 * The Go program does the web app's AI work: the web app holds no OpenAI key. Search and
 * «Спросить ИИ» need it; the rest of the site works without it.
 */
export function getRecallGo(): RecallGo {
  const env = parseEnv(webEnv);
  const key = credentialsSecret(env);
  if (!key)
    throw new Error("CREDENTIALS_KEY or TELEGRAM_WEBHOOK_SECRET is needed to reach the Go API");
  return { url: env.RECALL_GO_URL, key };
}

/** Embeddings for search, through the Go program. */
export function getAi(): AiProvider {
  ai ??= recallGoAi(getRecallGo());
  return ai;
}

/** The secret stored credentials are sealed with; null when the server has none (local dev). */
export function getCredentialsSecret(): string | null {
  return credentialsSecret(parseEnv(webEnv));
}
