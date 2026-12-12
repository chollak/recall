import { PgBoss } from "pg-boss";
import { z } from "zod";

/** One job per item: fetch, extract, summarise, tag. */
export const PROCESS_ITEM_QUEUE = "process-item";

export const processItemJob = z.object({ itemId: z.uuid() });
export type ProcessItemJob = z.infer<typeof processItemJob>;

/** After an item is ready: pull 1–3 thoughts out of it and link them to older ones. */
export const EXTRACT_THOUGHTS_QUEUE = "extract-thoughts";
export const extractThoughtsJob = z.object({ itemId: z.uuid(), userId: z.uuid() });
export type ExtractThoughtsJob = z.infer<typeof extractThoughtsJob>;

/** After thoughts are extracted: write them into 1–3 topic pages. */
export const UPDATE_TOPICS_QUEUE = "update-topics";
export const updateTopicsJob = z.object({ itemId: z.uuid(), userId: z.uuid() });
export type UpdateTopicsJob = z.infer<typeof updateTopicsJob>;

/**
 * Starts pg-boss on the app database (its tables live in the `pgboss` schema) and makes
 * sure our queues exist. Policy `short` keeps at most one queued job per item, so the bot
 * and the sweeper can both enqueue the same item without doing the work twice.
 */
export async function startQueue(databaseUrl: string): Promise<PgBoss> {
  const boss = new PgBoss(databaseUrl);
  await boss.start();
  await boss.createQueue(PROCESS_ITEM_QUEUE, {
    policy: "short",
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 300,
  });
  await boss.createQueue(EXTRACT_THOUGHTS_QUEUE, {
    policy: "short",
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 300,
  });
  await boss.createQueue(UPDATE_TOPICS_QUEUE, {
    policy: "short",
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 600,
  });
  return boss;
}

export function enqueueProcessItem(boss: PgBoss, itemId: string): Promise<string | null> {
  return boss.send(PROCESS_ITEM_QUEUE, { itemId } satisfies ProcessItemJob, {
    singletonKey: itemId,
  });
}

export function enqueueExtractThoughts(
  boss: PgBoss,
  job: ExtractThoughtsJob,
): Promise<string | null> {
  return boss.send(EXTRACT_THOUGHTS_QUEUE, job, {
    singletonKey: job.itemId,
  });
}

export function enqueueUpdateTopics(boss: PgBoss, job: UpdateTopicsJob): Promise<string | null> {
  return boss.send(UPDATE_TOPICS_QUEUE, job, { singletonKey: job.itemId });
}
