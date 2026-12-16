import { createServer } from "node:http";
import { answerQuestion } from "@recall/core/chat";
import { enqueueProcessItem } from "@recall/core/queue";
import { checkAiLimit, limitMessage } from "@recall/core/rate-limit";
import type { ServiceRuntime } from "@recall/core/service-runtime";
import { webhookCallback } from "grammy";
import { createBot } from "./bot";
import type { BotEnv } from "./env";

/** Starts the bot on a shared runtime (webhook in production, polling locally). Returns its stop. */
export async function runBot(env: BotEnv, runtime: ServiceRuntime): Promise<() => Promise<void>> {
  const { database, ai, queue, logger } = runtime;
  const bot = createBot(env.TELEGRAM_BOT_TOKEN, {
    db: database.db,
    logger,
    ask: async (userId, question) => {
      const limit = await checkAiLimit(database.db, userId, "chat");
      if (!limit.ok)
        return { answer: limitMessage("chat", limit.retryAfterMinutes), citations: [] };
      return answerQuestion({ db: database.db, ai }, userId, question);
    },
    onItemSaved: async (item) => {
      await enqueueProcessItem(queue, item.id);
    },
  });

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
    return async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };
  }

  // Polling and a webhook can't coexist. Never drop a webhook here: it is most likely
  // production's, and a local run would silently take the live bot over.
  const { url } = await bot.api.getWebhookInfo();
  if (url)
    throw new Error(`bot token has a webhook (${url}); use a separate dev bot for local runs`);
  void bot.start({
    allowed_updates: ["message", "edited_message", "callback_query"],
    onStart: (me) => logger.info({ username: me.username }, "bot polling"),
  });
  return () => bot.stop();
}
