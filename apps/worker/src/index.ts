import { createLiveAiProvider } from "@recall/ai";
import { credentialsSecret, envSchema, goJobs, parseEnv } from "@recall/core";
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
  startQueue,
  UPDATE_TOPICS_QUEUE,
  type UpdateTopicsJob,
  updateTopicsJob,
} from "@recall/core/queue";
import { createSecretBox } from "@recall/core/secret-box";
import {
  createDb,
  listItemsWithoutThoughts,
  listItemsWithoutTopics,
  listStaleNewItemIds,
  listUnindexedItems,
  recordAiCall,
  releaseStuckItems,
} from "@recall/db";
import { createLogger, newRequestId, runWithContext, withSpan } from "@recall/observability";
import { startTracing } from "@recall/observability/tracing";
import { sendMorningBriefs } from "./brief";
import { syncDueContacts } from "./contacts-sync";
import { sendWeeklyDigests } from "./digest";
import { extractItemThoughts } from "./extract-thoughts";
import { createFetchPage } from "./fetch-page";
import { createHeartbeat } from "./heartbeat";
import { indexItem } from "./index-item";
import { ALL_TYPES, processItem } from "./process-item";
import { refreshProfiles } from "./profile";
import { deliverDueReminders } from "./reminders";
import { createVoiceDownloader } from "./telegram-files";
import { createMessageEditor, createMessageSender } from "./telegram-send";
import { updateItemTopics } from "./update-topics";

const env = parseEnv(
  envSchema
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
      GO_JOBS: true,
    })
    .partial({ TELEGRAM_WEBHOOK_SECRET: true }),
);
const logger = createLogger({
  service: "worker",
  betterStack:
    env.BETTERSTACK_SOURCE_TOKEN && env.BETTERSTACK_INGESTING_HOST
      ? { sourceToken: env.BETTERSTACK_SOURCE_TOKEN, ingestingHost: env.BETTERSTACK_INGESTING_HOST }
      : undefined,
});
const tracing = startTracing({
  service: "worker",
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

const boss = await startQueue(env.DATABASE_URL);
boss.on("error", (err) => logger.error({ err }, "queue error"));

/** Jobs the Go backend runs now; this worker leaves them alone (GO_JOBS). */
const handedToGo = goJobs(env.GO_JOBS);
if (handedToGo.size > 0) logger.info({ jobs: [...handedToGo] }, "jobs handed to the Go backend");

// Thoughts are their own job: a failed extraction must not redo the whole record.
const processDeps = {
  ...deps,
  onReady: async (item: { id: string; userId: string }) => {
    if (handedToGo.has("thoughts")) return;
    await enqueueExtractThoughts(boss, { itemId: item.id, userId: item.userId });
  },
};

await boss.work<ProcessItemJob>(PROCESS_ITEM_QUEUE, { batchSize: 1 }, async ([job]) => {
  // The Go backend polls new records itself; the job is acknowledged and dropped here.
  if (!job || handedToGo.has("items")) return;
  const { itemId } = processItemJob.parse(job.data);
  await runWithContext({ requestId: `job-${job.id}` }, () =>
    withSpan("process_item", { item_id: itemId }, () => processItem(processDeps, itemId)),
  );
});

await boss.work<ExtractThoughtsJob>(EXTRACT_THOUGHTS_QUEUE, { batchSize: 1 }, async ([job]) => {
  // The Go backend finds records without thoughts itself; topic pages follow via the sweep.
  if (!job || handedToGo.has("thoughts")) return;
  const data = extractThoughtsJob.parse(job.data);
  await runWithContext({ requestId: `job-${job.id}` }, () =>
    withSpan("extract_thoughts", { item_id: data.itemId }, () => extractItemThoughts(deps, data)),
  );
  if (!handedToGo.has("topics")) await enqueueUpdateTopics(boss, data);
});

// Pages are written one record at a time, so two records never rewrite the same page at once.
await boss.work<UpdateTopicsJob>(UPDATE_TOPICS_QUEUE, { batchSize: 1 }, async ([job]) => {
  // The Go backend finds records whose thoughts are not in pages yet by itself.
  if (!job || handedToGo.has("topics")) return;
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
  if (!handedToGo.has("items")) {
    const released = await releaseStuckItems(database.db, new Date(Date.now() - STUCK_MS));
    if (released) logger.warn({ count: released }, "released items stuck in processing");
    const ids = await listStaleNewItemIds(database.db, {
      olderThan: new Date(Date.now() - SWEEP_MS),
      types: ALL_TYPES,
    });
    for (const id of ids) await enqueueProcessItem(boss, id);
    if (ids.length) logger.info({ count: ids.length }, "re-queued stale items");
  }
  if (!handedToGo.has("reminders")) {
    const reminded = await deliverDueReminders({ ...deps, sendMessage: deps.sendMessage });
    if (reminded) logger.info({ count: reminded }, "reminders sent");
  }
  if (!handedToGo.has("digest")) {
    const digests = await sendWeeklyDigests(deps);
    if (digests) logger.info({ count: digests }, "weekly digests sent");
  }
  if (contactsBox && !handedToGo.has("contacts")) {
    const contacts = await syncDueContacts({
      db: database.db,
      logger,
      fetchContacts: fetchICloudContacts,
      box: contactsBox,
    });
    if (contacts) logger.info({ count: contacts }, "address books synced");
  }
  if (!handedToGo.has("brief")) {
    const briefs = await sendMorningBriefs(deps);
    if (briefs) logger.info({ count: briefs }, "morning briefs sent");
  }
  if (!handedToGo.has("profile")) {
    const profiles = await refreshProfiles(deps);
    if (profiles) logger.info({ count: profiles }, "owner profiles rewritten");
  }
  // New records get thoughts here too: within a minute of being ready, and old ones as backfill.
  if (!handedToGo.has("thoughts"))
    for (const item of await listItemsWithoutThoughts(database.db, 10))
      await enqueueExtractThoughts(boss, { itemId: item.id, userId: item.userId });
  // Topic pages: records whose job was lost, and the backlog from before pages existed.
  if (!handedToGo.has("topics"))
    for (const item of await listItemsWithoutTopics(database.db, 5))
      await enqueueUpdateTopics(boss, { itemId: item.id, userId: item.userId });
  // Backfill: items processed before indexing existed, or seeded demo data.
  if (!handedToGo.has("index")) {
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
}

logger.info("worker started");

async function shutdown(signal: string) {
  logger.info({ signal }, "worker stopping");
  clearInterval(sweep);
  await boss.stop({ graceful: true });
  await database.close();
  await tracing?.shutdown();
  process.exit(0);
}
process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
