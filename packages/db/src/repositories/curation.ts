import { and, count, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import type { Database } from "../client";
import { items, itemTags, tags } from "../schema";
import type { Item } from "./items";

/** What a person can correct after the AI has filed a record. */
export interface Classification {
  kind?: NonNullable<Item["kind"]> | undefined;
  para?: Item["para"] | undefined;
}

/** Changes a record's kind and/or PARA folder; false if the record isn't the user's. */
export async function updateItemClassification(
  db: Database,
  userId: string,
  itemId: string,
  change: Classification,
): Promise<boolean> {
  const set: Classification = {};
  if (change.kind) set.kind = change.kind;
  if (change.para) set.para = change.para;
  if (!set.kind && !set.para) return false;
  const rows = await db
    .update(items)
    .set(set)
    .where(and(eq(items.id, itemId), eq(items.userId, userId)))
    .returning({ id: items.id });
  return rows.length > 0;
}

/** Lower-cased, trimmed, without `#`, empty and repeated names dropped, at most 20. */
export function normalizeTagNames(names: string[]): string[] {
  const clean = names.map((n) => n.trim().replace(/^#+/, "").trim().toLowerCase()).filter(Boolean);
  return [...new Set(clean)].slice(0, 20);
}

/**
 * Replaces a record's tags with `names` as the person typed them (stored as `user` tags).
 * Tags left without records stay in the vocabulary. False if the record isn't the user's.
 */
export async function setItemTags(
  db: Database,
  userId: string,
  itemId: string,
  names: string[],
): Promise<boolean> {
  const wanted = normalizeTagNames(names);
  return db.transaction(async (tx) => {
    const [owned] = await tx
      .select({ id: items.id })
      .from(items)
      .where(and(eq(items.id, itemId), eq(items.userId, userId)));
    if (!owned) return false;
    await tx.delete(itemTags).where(eq(itemTags.itemId, itemId));
    if (wanted.length === 0) return true;
    await tx
      .insert(tags)
      .values(wanted.map((name) => ({ userId, name })))
      .onConflictDoNothing({ target: [tags.userId, tags.name] });
    const ids = await tx
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.userId, userId), inArray(tags.name, wanted)));
    await tx
      .insert(itemTags)
      .values(ids.map((t) => ({ itemId, tagId: t.id, source: "user" as const })));
    return true;
  });
}

/** Records stay in the inbox this long; older unconfirmed ones drop out quietly. */
export const INBOX_DAYS = 14;

function inboxWhere(userId: string, now: Date) {
  return and(
    eq(items.userId, userId),
    eq(items.status, "ready"),
    isNull(items.reviewedAt),
    gte(items.createdAt, new Date(now.getTime() - INBOX_DAYS * 86_400_000)),
  );
}

/** Ready records the person hasn't confirmed yet, newest first. */
export async function listInbox(
  db: Database,
  userId: string,
  limit = 50,
  now = new Date(),
): Promise<Item[]> {
  return db
    .select()
    .from(items)
    .where(inboxWhere(userId, now))
    .orderBy(desc(items.createdAt), desc(items.id))
    .limit(limit);
}

export async function countInbox(db: Database, userId: string, now = new Date()): Promise<number> {
  const [row] = await db.select({ n: count() }).from(items).where(inboxWhere(userId, now));
  return row?.n ?? 0;
}

/** «Ок» on one record, or on all of them when `itemId` is omitted. Returns how many changed. */
export async function markReviewed(
  db: Database,
  userId: string,
  itemId?: string,
  now = new Date(),
): Promise<number> {
  const rows = await db
    .update(items)
    .set({ reviewedAt: now })
    .where(
      and(
        eq(items.userId, userId),
        isNull(items.reviewedAt),
        itemId ? eq(items.id, itemId) : undefined,
      ),
    )
    .returning({ id: items.id });
  return rows.length;
}
