import { credentialsSecret, envSchema } from "@recall/core";
import { fetchICloudContacts } from "@recall/core/contacts";
import {
  EXTRACT_THOUGHTS_QUEUE,
  type ExtractThoughtsJob,
  enqueueExtractThoughts,
  enqueueProcessItem,
  enqueueUpdateTopics,
  extractThoughtsJob,
  PROCESS_ITEM_QUEUE,
  type ProcessItemJob,
  processItemJob,
  UPDATE_TOPICS_QUEUE,
  type UpdateTopicsJob,
  updateTopicsJob,
} from "@recall/core/queue";
import { createSecretBox } from "@recall/core/secret-box";
import type { ServiceRuntime } from "@recall/core/service-runtime";
import {
  listItemsWithoutThoughts,
  listItemsWithoutTopics,
  listStaleNewItemIds,
  listUnindexedItems,
  releaseStuckItems,
} from "@recall/db";
import { newRequestId, runWithContext, withSpan } from "@recall/observability";
import type { z } from "zod";
import { sendMorningBriefs } from "./brief";
import { syncDueContacts } from "./contacts-sync";
import { sendWeeklyDigests } from "./digest";
import { extractItemThoughts } from "./extract-thoughts";
import { createFetchPage } from "./fetch-page";
import { createHeartbeat } from "./heartbeat";
import { indexItem } from "./index-item";
import { ALL_TYPES, processItem } from "./process-item";
import { deliverDueReminders } from "./reminders";
import { createVoiceDownloader } from "./telegram-files";
import { createMessageEditor, createMessageSender } from "./telegram-send";
import { updateItemTopics } from "./update-topics";

export const workerEnvSchema = envSchema
  .pick({
    NODE_ENV: true,
    DATABASE_URL: true,
    OPENAI_API_KEY: true,
    TELEGRAM_BOT_TOKEN: true,
    TELEGRAM_WEBHOOK_SECRET: true,
    CREDENTIALS_KEY: true,
    BETTERSTACK_SOURCE_TOKEN: true,
    BETTERSTACK_INGESTING_HOST: true,
    BETTERSTACK_HEARTBEAT_URL: true,
  })
  .partial({ TELEGRAM_WEBHOOK_SECRET: true });

export type WorkerEnv = z.infer<typeof workerEnvSchema>;

/** Starts the queue workers and the one-minute sweep on a shared runtime. Returns its stop. */
export async function runWorker(
  env: WorkerEnv,
  runtime: ServiceRuntime,
): Promise<() => Promise<void>> {
  const { database, ai, logger, queue: boss } = runtime;
  const deps = {
    db: database.db,
    ai,
    fetchPage: createFetchPage(),
    downloadVoice: createVoiceDownloader(env.TELEGRAM_BOT_TOKEN),
    sendMessage: createMessageSender(env.TELEGRAM_BOT_TOKEN),
    editMessage: createMessageEditor(env.TELEGRAM_BOT_TOKEN),
    logger,
  };

  /** Without a server secret (local dev) stored passwords can't be read, so contacts don't sync. */
  const secret = credentialsSecret(env);
  const contactsBox = secret ? createSecretBox(secret) : null;

  // Thoughts are their own job: a failed extraction must not redo the whole record.
  const processDeps = {
    ...deps,
    onReady: async (item: { id: string; userId: string }) => {
      await enqueueExtractThoughts(boss, { itemId: item.id, userId: item.userId });
    },
  };

  await boss.work<ProcessItemJob>(PROCESS_ITEM_QUEUE, { batchSize: 1 }, async ([job]) => {
    if (!job) return;
    const { itemId } = processItemJob.parse(job.data);
    await runWithContext({ requestId: `job-${job.id}` }, () =>
      withSpan("process_item", { item_id: itemId }, () => processItem(processDeps, itemId)),
    );
  });

  await boss.work<ExtractThoughtsJob>(EXTRACT_THOUGHTS_QUEUE, { batchSize: 1 }, async ([job]) => {
    if (!job) return;
    const data = extractThoughtsJob.parse(job.data);
    await runWithContext({ requestId: `job-${job.id}` }, () =>
      withSpan("extract_thoughts", { item_id: data.itemId }, () => extractItemThoughts(deps, data)),
    );
    await enqueueUpdateTopics(boss, data);
  });

  // Pages are written one record at a time, so two records never rewrite the same page at once.
  await boss.work<UpdateTopicsJob>(UPDATE_TOPICS_QUEUE, { batchSize: 1 }, async ([job]) => {
    if (!job) return;
    const data = updateTopicsJob.parse(job.data);
    await runWithContext({ requestId: `job-${job.id}` }, () =>
      withSpan("update_topics", { item_id: data.itemId }, () => updateItemTopics(deps, data)),
    );
  });

  const heartbeat = createHeartbeat(env.BETTERSTACK_HEARTBEAT_URL, (err) =>
    logger.warn({ err }, "heartbeat ping failed"),
  );

  /** Re-queues items whose job never made it (e.g. the queue was down when the bot saved them). */
  const SWEEP_MS = 60_000;
  const sweep = setInterval(() => {
    void runWithContext({ requestId: newRequestId() }, async () => {
      try {
        await withSpan("sweep", {}, () => runSweep());
        await heartbeat();
      } catch (err) {
        logger.error({ err }, "sweep failed");
      }
    });
  }, SWEEP_MS);

  /** Longer than a job's 300 s expiry, so a live job is never taken away from its worker. */
  const STUCK_MS = 10 * 60_000;

  async function runSweep() {
    const released = await releaseStuckItems(database.db, new Date(Date.now() - STUCK_MS));
    if (released) logger.warn({ count: released }, "released items stuck in processing");
    const ids = await listStaleNewItemIds(database.db, {
      olderThan: new Date(Date.now() - SWEEP_MS),
      types: ALL_TYPES,
    });
    for (const id of ids) await enqueueProcessItem(boss, id);
    if (ids.length) logger.info({ count: ids.length }, "re-queued stale items");
    const reminded = await deliverDueReminders({ ...deps, sendMessage: deps.sendMessage });
    if (reminded) logger.info({ count: reminded }, "reminders sent");
    const digests = await sendWeeklyDigests(deps);
    if (digests) logger.info({ count: digests }, "weekly digests sent");
    if (contactsBox) {
      const contacts = await syncDueContacts({
        db: database.db,
        logger,
        fetchContacts: fetchICloudContacts,
        box: contactsBox,
      });
      if (contacts) logger.info({ count: contacts }, "address books synced");
    }
    const briefs = await sendMorningBriefs(deps);
    if (briefs) logger.info({ count: briefs }, "morning briefs sent");
    // New records get thoughts here too: within a minute of being ready, and old ones as backfill.
    for (const item of await listItemsWithoutThoughts(database.db, 10))
      await enqueueExtractThoughts(boss, { itemId: item.id, userId: item.userId });
    // Topic pages: records whose job was lost, and the backlog from before pages existed.
    for (const item of await listItemsWithoutTopics(database.db, 5))
      await enqueueUpdateTopics(boss, { itemId: item.id, userId: item.userId });
    // Backfill: items processed before indexing existed, or seeded demo data.
    for (const item of await listUnindexedItems(database.db, 20)) {
      await indexItem(deps, {
        id: item.id,
        userId: item.userId,
        title: item.title ?? "",
        summary: item.summary ?? "",
        text: item.cleanText ?? item.rawText ?? item.summary ?? "",
      });
    }
  }

  logger.info("worker started");
  return async () => clearInterval(sweep);
}
