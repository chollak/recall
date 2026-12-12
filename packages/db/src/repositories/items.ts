import { and, count, desc, eq, gte, or, type SQL, sql } from "drizzle-orm";
import type { Database } from "../client";
import { items, itemTags, tags } from "../schema";

export type Item = typeof items.$inferSelect;
export type NewItem = Pick<
  typeof items.$inferInsert,
  | "type"
  | "sourceUrl"
  | "rawText"
  | "title"
  | "telegramMessageId"
  | "telegramFileId"
  | "mediaDurationSec"
  | "createdAt"
>;
/** Position in the feed; pass the last item's values to get the next page. */
export type ItemCursor = Pick<Item, "createdAt" | "id">;
export type ItemStatus = Item["status"];

/** Narrows a feed or a search; every field is optional and they combine with AND. */
export interface ItemFilter {
  type?: Item["type"] | undefined;
  kind?: NonNullable<Item["kind"]> | undefined;
  para?: Item["para"] | undefined;
  /** Exact tag name, as stored (lower case). */
  tag?: string | undefined;
  /** Saved at or after this moment. */
  since?: Date | undefined;
}

/** WHERE conditions for one user's items matching the filter. */
export function itemFilterSql(userId: string, filter: ItemFilter = {}): SQL[] {
  const where: SQL[] = [eq(items.userId, userId)];
  if (filter.type) where.push(eq(items.type, filter.type));
  if (filter.kind) where.push(eq(items.kind, filter.kind));
  if (filter.para) where.push(eq(items.para, filter.para));
  if (filter.since) where.push(gte(items.createdAt, filter.since));
  if (filter.tag)
    where.push(
      sql`exists (select 1 from ${itemTags} join ${tags} on ${tags.id} = ${itemTags.tagId}
          where ${itemTags.itemId} = ${items.id} and ${tags.userId} = ${userId}
          and ${tags.name} = ${filter.tag})`,
    );
  return where;
}

export async function createItem(db: Database, userId: string, input: NewItem): Promise<Item> {
  const [item] = await db
    .insert(items)
    .values({ ...input, userId })
    .returning();
  if (!item) throw new Error("createItem returned no row");
  return item;
}

/**
 * Idempotent save of a Telegram message: a webhook retry of the same message
 * returns the existing item with `created: false` instead of a duplicate.
 */
export async function saveTelegramItem(
  db: Database,
  userId: string,
  input: NewItem & { telegramMessageId: number },
): Promise<{ item: Item; created: boolean }> {
  const [inserted] = await db
    .insert(items)
    .values({ ...input, userId })
    .onConflictDoNothing({ target: [items.userId, items.telegramMessageId] })
    .returning();
  if (inserted) return { item: inserted, created: true };
  const [existing] = await db
    .select()
    .from(items)
    .where(and(eq(items.userId, userId), eq(items.telegramMessageId, input.telegramMessageId)))
    .limit(1);
  if (!existing) throw new Error("saveTelegramItem: conflict without an existing row");
  return { item: existing, created: false };
}

/** The user's earlier item saved from this exact link, if any; used to skip duplicates. */
export async function findItemBySourceUrl(
  db: Database,
  userId: string,
  sourceUrl: string,
): Promise<Item | undefined> {
  const [item] = await db
    .select()
    .from(items)
    .where(and(eq(items.userId, userId), eq(items.sourceUrl, sourceUrl)))
    .orderBy(items.createdAt)
    .limit(1);
  return item;
}

/** Remembers the bot's confirmation, so a reply to it finds the item. */
export async function setBotReplyId(
  db: Database,
  userId: string,
  itemId: string,
  botReplyId: number,
): Promise<void> {
  await db
    .update(items)
    .set({ botReplyId })
    .where(and(eq(items.userId, userId), eq(items.id, itemId)));
}

/** The item behind a Telegram message: the user's original message or the bot's reply to it. */
export async function findItemByTelegramMessage(
  db: Database,
  userId: string,
  messageId: number,
): Promise<Item | undefined> {
  const [item] = await db
    .select()
    .from(items)
    .where(
      and(
        eq(items.userId, userId),
        or(eq(items.telegramMessageId, messageId), eq(items.botReplyId, messageId)),
      ),
    )
    .limit(1);
  return item;
}

/**
 * New text for an item the user added to or edited: the AI reads it again from scratch.
 * Voice items keep their transcript in raw text, so an addition is appended the same way.
 */
export async function amendItem(
  db: Database,
  userId: string,
  itemId: string,
  rawText: string,
): Promise<Item | undefined> {
  const [item] = await db
    .update(items)
    .set({ rawText, status: "new", error: null, updatedAt: new Date() })
    .where(and(eq(items.userId, userId), eq(items.id, itemId)))
    .returning();
  return item;
}

/** Deletes one of the user's items with its tags, chunks, links and reminders (cascade). */
export async function deleteItem(db: Database, userId: string, itemId: string): Promise<boolean> {
  const rows = await db
    .delete(items)
    .where(and(eq(items.userId, userId), eq(items.id, itemId)))
    .returning({ id: items.id });
  return rows.length > 0;
}

/** «Повторить» on a failed item: back to "new", and the worker's sweep picks it up. */
export async function retryFailedItem(
  db: Database,
  userId: string,
  itemId: string,
): Promise<boolean> {
  const rows = await db
    .update(items)
    .set({ status: "new", error: null, updatedAt: new Date() })
    .where(and(eq(items.userId, userId), eq(items.id, itemId), eq(items.status, "failed")))
    .returning({ id: items.id });
  return rows.length > 0;
}

/** Scoped by user: another user's item id returns undefined, never their data. */
export async function getItem(db: Database, userId: string, id: string): Promise<Item | undefined> {
  const [item] = await db
    .select()
    .from(items)
    .where(and(eq(items.userId, userId), eq(items.id, id)))
    .limit(1);
  return item;
}

/**
 * Newest first. Pages with a (createdAt, id) cursor, so items saved in the same
 * millisecond are neither skipped nor repeated.
 */
export async function listItems(
  db: Database,
  userId: string,
  options: ItemFilter & {
    limit?: number | undefined;
    after?: ItemCursor | undefined;
  } = {},
): Promise<Item[]> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  const { after } = options;
  const filters = itemFilterSql(userId, options);
  if (after)
    filters.push(sql`(${items.createdAt}, ${items.id}) < (${after.createdAt}, ${after.id})`);
  return db
    .select()
    .from(items)
    .where(and(...filters))
    .orderBy(desc(items.createdAt), desc(items.id))
    .limit(limit);
}

/** How many items sit in each PARA folder, for the feed tabs. */
export async function countItemsByPara(
  db: Database,
  userId: string,
): Promise<Partial<Record<Item["para"], number>>> {
  const rows = await db
    .select({ para: items.para, n: count() })
    .from(items)
    .where(eq(items.userId, userId))
    .groupBy(items.para);
  return Object.fromEntries(rows.map((r) => [r.para, r.n]));
}

/** Worker-side status transition; `error` is cleared unless the item failed. */
export async function setItemStatus(
  db: Database,
  id: string,
  status: ItemStatus,
  error?: string,
): Promise<void> {
  await db
    .update(items)
    .set({ status, error: status === "failed" ? (error ?? "unknown error") : null })
    .where(eq(items.id, id));
}
