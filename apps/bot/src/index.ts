import { createServer } from "node:http";
import { createLiveAiProvider } from "@recall/ai";
import { goJobs, parseEnv } from "@recall/core";
import { answerQuestion } from "@recall/core/chat";
import { enqueueProcessItem, startQueue } from "@recall/core/queue";
import { checkAiLimit, limitMessage } from "@recall/core/rate-limit";
import { createDb, recordAiCall } from "@recall/db";
import { createLogger } from "@recall/observability";
import { startTracing } from "@recall/observability/tracing";
import { webhookCallback } from "grammy";
import { createBot } from "./bot";
import { botEnvSchema } from "./env";

const env = parseEnv(botEnvSchema);
const logger = createLogger({
  service: "bot",
  betterStack:
    env.BETTERSTACK_SOURCE_TOKEN && env.BETTERSTACK_INGESTING_HOST
      ? { sourceToken: env.BETTERSTACK_SOURCE_TOKEN, ingestingHost: env.BETTERSTACK_INGESTING_HOST }
      : undefined,
});
const tracing = startTracing({
  service: "bot",
  betterStack:
    env.BETTERSTACK_SOURCE_TOKEN && env.BETTERSTACK_INGESTING_HOST
      ? { sourceToken: env.BETTERSTACK_SOURCE_TOKEN, ingestingHost: env.BETTERSTACK_INGESTING_HOST }
      : undefined,
});
const database = createDb(env.DATABASE_URL, { max: 5 });
const ai = createLiveAiProvider({
  openaiApiKey: env.OPENAI_API_KEY,
  recorder: (record) => recordAiCall(database.db, record),
  onRecordError: (err) => logger.warn({ err }, "failed to record AI call"),
});
// The Go backend polls new records itself; the queue is only needed while Node processes them.
const queue = goJobs(env.GO_JOBS).has("items") ? null : await startQueue(env.DATABASE_URL);
queue?.on("error", (err) => logger.error({ err }, "queue error"));
const bot = createBot(env.TELEGRAM_BOT_TOKEN, {
  db: database.db,
  logger,
  ask: async (userId, question) => {
    const limit = await checkAiLimit(database.db, userId, "chat");
    if (!limit.ok) return { answer: limitMessage("chat", limit.retryAfterMinutes), citations: [] };
    return answerQuestion({ db: database.db, ai }, userId, question);
  },
  onItemSaved: async (item) => {
    if (queue) await enqueueProcessItem(queue, item.id);
  },
});

async function shutdown(signal: string) {
  logger.info({ signal }, "bot stopping");
  await bot.stop();
  await queue?.stop({ graceful: true });
  await database.close();
  await tracing?.shutdown();
  process.exit(0);
}
process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

if (env.BOT_WEBHOOK_URL && env.TELEGRAM_WEBHOOK_SECRET) {
  const webhookPath = new URL(env.BOT_WEBHOOK_URL).pathname;
  const handleUpdate = webhookCallback(bot, "http", { secretToken: env.TELEGRAM_WEBHOOK_SECRET });
  const server = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" }).end('{"status":"ok"}');
      return;
    }
    if (req.method === "POST" && req.url === webhookPath) {
      void handleUpdate(req, res);
      return;
    }
    res.writeHead(404).end();
  });
  await bot.init();
  await bot.api.setWebhook(env.BOT_WEBHOOK_URL, {
    secret_token: env.TELEGRAM_WEBHOOK_SECRET,
    allowed_updates: ["message", "edited_message", "callback_query"],
  });
  server.listen(env.BOT_PORT, () =>
    logger.info({ port: env.BOT_PORT, path: webhookPath }, "bot webhook listening"),
  );
} else {
  // Polling and a webhook can't coexist. Never drop a webhook here: it is most likely
  // production's, and a local run would silently take the live bot over.
  const { url } = await bot.api.getWebhookInfo();
  if (url) {
    logger.error({ url }, "bot token has a webhook; use a separate dev bot for local runs");
    await database.close();
    process.exit(1);
  }
  void bot.start({
    allowed_updates: ["message", "edited_message", "callback_query"],
    onStart: (me) => logger.info({ username: me.username }, "bot polling"),
  });
}
