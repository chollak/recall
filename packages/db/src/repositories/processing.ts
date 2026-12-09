import { and, asc, count, eq, gte, inArray, lt, min, sql } from "drizzle-orm";
import type { Database } from "../client";
import { aiCalls, items, itemTags, tags } from "../schema";
import type { Item } from "./items";

/**
 * Worker-side: takes an item for processing. Returns undefined if it is gone, already
 * done, or another worker holds it, so a duplicate job is a no-op.
 */
export async function claimItem(db: Database, id: string): Promise<Item | undefined> {
  const [item] = await db
    .update(items)
    .set({ status: "processing", error: null, updatedAt: new Date() })
    .where(and(eq(items.id, id), inArray(items.status, ["new", "failed"])))
    .returning();
  return item;
}

/** Puts a claimed item back, e.g. when its type is handled by a later task. */
export async function releaseItem(db: Database, id: string): Promise<void> {
  await db.update(items).set({ status: "new" }).where(eq(items.id, id));
}

export interface ItemAnalysis {
  title: string;
  summary: string;
  cleanText: string;
  tags: string[];
  kind?: Item["kind"] | undefined;
  para?: Item["para"] | undefined;
}

/** Saves the AI result and AI tags in one transaction and marks the item ready. */
export async function completeItem(
  db: Database,
  item: Pick<Item, "id" | "userId">,
  result: ItemAnalysis,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(items)
      .set({
        title: result.title,
        summary: result.summary,
        cleanText: result.cleanText,
        ...(result.kind ? { kind: result.kind } : {}),
        ...(result.para ? { para: result.para } : {}),
        status: "ready",
        error: null,
        updatedAt: new Date(),
      })
      .where(eq(items.id, item.id));
    if (result.tags.length === 0) return;
    await tx
      .insert(tags)
      .values(result.tags.map((name) => ({ userId: item.userId, name })))
      .onConflictDoNothing({ target: [tags.userId, tags.name] });
    const rows = await tx
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.userId, item.userId), inArray(tags.name, result.tags)));
    await tx
      .insert(itemTags)
      .values(rows.map((t) => ({ itemId: item.id, tagId: t.id, source: "ai" as const })))
      .onConflictDoNothing();
  });
}

/** The user's tag vocabulary, most used first, so the AI reuses tags instead of inventing synonyms. */
export async function listUserTagNames(
  db: Database,
  userId: string,
  limit = 50,
): Promise<string[]> {
  const rows = await db
    .select({ name: tags.name })
    .from(tags)
    .leftJoin(itemTags, eq(itemTags.tagId, tags.id))
    .where(eq(tags.userId, userId))
    .groupBy(tags.id, tags.name)
    .orderBy(sql`count(${itemTags.itemId}) desc`, asc(tags.name))
    .limit(limit);
  return rows.map((r) => r.name);
}

export async function listItemTagNames(
  db: Database,
  userId: string,
  itemId: string,
): Promise<string[]> {
  const rows = await db
    .select({ name: tags.name })
    .from(itemTags)
    .innerJoin(tags, eq(tags.id, itemTags.tagId))
    .where(and(eq(tags.userId, userId), eq(itemTags.itemId, itemId)))
    .orderBy(asc(tags.name));
  return rows.map((r) => r.name);
}

/** Items still `new` after `olderThan`: their job was lost (e.g. queue down when saved). */
export async function listStaleNewItemIds(
  db: Database,
  options: { olderThan: Date; types: Item["type"][]; limit?: number },
): Promise<string[]> {
  const { olderThan, types, limit = 100 } = options;
  if (types.length === 0) return [];
  const rows = await db
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.status, "new"), inArray(items.type, types), lt(items.createdAt, olderThan)))
    .orderBy(asc(items.createdAt))
    .limit(limit);
  return rows.map((r) => r.id);
}

/**
 * Items left in "processing" by a worker that died mid-job (restart, deploy, OOM). pg-boss
 * retries the job, but the claim only takes new or failed items, so without this they would
 * show «разбираю…» forever. Puts them back to "new" for the sweeper; returns how many.
 */
export async function releaseStuckItems(db: Database, olderThan: Date): Promise<number> {
  const rows = await db
    .update(items)
    .set({ status: "new", updatedAt: new Date() })
    .where(and(eq(items.status, "processing"), lt(items.updatedAt, olderThan)))
    .returning({ id: items.id });
  return rows.length;
}

export async function recordAiCall(
  db: Database,
  record: {
    userId: string | null;
    purpose: string;
    model: string;
    tokensIn: number;
    tokensOut: number;
    costUsd: number;
    latencyMs: number;
  },
): Promise<void> {
  await db.insert(aiCalls).values({ ...record, costUsd: record.costUsd.toFixed(6) });
}

/** Stores the transcript of a voice item as its text, so search and chat see what was said. */
export async function setItemRawText(db: Database, id: string, rawText: string): Promise<void> {
  await db.update(items).set({ rawText, updatedAt: new Date() }).where(eq(items.id, id));
}

/** Tag names for a page of items in one query, keyed by item id. */
export async function listTagsForItems(
  db: Database,
  userId: string,
  itemIds: string[],
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (itemIds.length === 0) return result;
  const rows = await db
    .select({ itemId: itemTags.itemId, name: tags.name })
    .from(itemTags)
    .innerJoin(tags, eq(tags.id, itemTags.tagId))
    .where(and(eq(tags.userId, userId), inArray(itemTags.itemId, itemIds)))
    .orderBy(asc(tags.name));
  for (const row of rows) result.set(row.itemId, [...(result.get(row.itemId) ?? []), row.name]);
  return result;
}

/** How many AI calls with these purposes the user made since a moment, and the oldest one. */
export async function countAiCalls(
  db: Database,
  userId: string,
  purposes: string[],
  since: Date,
): Promise<{ count: number; oldest: Date | null }> {
  const [row] = await db
    .select({ count: count(), oldest: min(aiCalls.createdAt) })
    .from(aiCalls)
    .where(
      and(
        eq(aiCalls.userId, userId),
        inArray(aiCalls.purpose, purposes),
        gte(aiCalls.createdAt, since),
      ),
    );
  return { count: row?.count ?? 0, oldest: row?.oldest ?? null };
}
