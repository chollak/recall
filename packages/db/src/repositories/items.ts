import { and, desc, eq, lt } from "drizzle-orm";
import type { Database } from "../client";
import { items } from "../schema";

export type Item = typeof items.$inferSelect;
export type NewItem = Pick<
  typeof items.$inferInsert,
  "type" | "sourceUrl" | "rawText" | "title" | "telegramMessageId"
>;
export type ItemStatus = Item["status"];

export async function createItem(db: Database, userId: string, input: NewItem): Promise<Item> {
  const [item] = await db
    .insert(items)
    .values({ ...input, userId })
    .returning();
  if (!item) throw new Error("createItem returned no row");
  return item;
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

/** Newest first; pass the last item's createdAt as `before` for the next page. */
export async function listItems(
  db: Database,
  userId: string,
  options: { limit?: number | undefined; before?: Date | undefined } = {},
): Promise<Item[]> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  const where = options.before
    ? and(eq(items.userId, userId), lt(items.createdAt, options.before))
    : eq(items.userId, userId);
  return db.select().from(items).where(where).orderBy(desc(items.createdAt)).limit(limit);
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
