import { and, cosineDistance, desc, eq, ne, sql } from "drizzle-orm";
import type { Database } from "../client";
import { chunks, itemLinks, items } from "../schema";
import type { Item } from "./items";

/** Replaces an item's chunks atomically, so a re-run never leaves a mix of old and new. */
export async function replaceChunks(
  db: Database,
  itemId: string,
  rows: { text: string; embedding: number[] }[],
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(chunks).where(eq(chunks.itemId, itemId));
    if (rows.length === 0) return;
    await tx
      .insert(chunks)
      .values(rows.map((r, idx) => ({ itemId, idx, text: r.text, embedding: r.embedding })));
  });
}

/**
 * The user's other items closest to `embedding`, by their best-matching chunk.
 * Score is cosine similarity in [-1, 1]; only scores ≥ `minScore` are returned.
 */
export async function findSimilarItems(
  db: Database,
  userId: string,
  itemId: string,
  embedding: number[],
  options: { limit?: number; minScore?: number } = {},
): Promise<{ itemId: string; score: number }[]> {
  const { limit = 5, minScore = 0.5 } = options;
  const score = sql<number>`max(1 - (${cosineDistance(chunks.embedding, embedding)}))`;
  const rows = await db
    .select({ itemId: chunks.itemId, score })
    .from(chunks)
    .innerJoin(items, eq(items.id, chunks.itemId))
    .where(and(eq(items.userId, userId), ne(chunks.itemId, itemId)))
    .groupBy(chunks.itemId)
    .having(sql`${score} >= ${minScore}`)
    .orderBy(desc(score))
    .limit(limit);
  return rows.map((r) => ({ itemId: r.itemId, score: Number(r.score) }));
}

/** Stores links in both directions, so either item lists the other as related. */
export async function saveItemLinks(
  db: Database,
  itemId: string,
  links: { itemId: string; score: number }[],
): Promise<void> {
  if (links.length === 0) return;
  const rows = links.flatMap((l) => [
    { fromItemId: itemId, toItemId: l.itemId, score: l.score },
    { fromItemId: l.itemId, toItemId: itemId, score: l.score },
  ]);
  await db
    .insert(itemLinks)
    .values(rows)
    .onConflictDoUpdate({
      target: [itemLinks.fromItemId, itemLinks.toItemId],
      set: { score: sql`excluded.score` },
    });
}

/** Related items for one item, strongest first, scoped to the user. */
export async function listRelatedItems(
  db: Database,
  userId: string,
  itemId: string,
  limit = 5,
): Promise<{ id: string; title: string | null; score: number }[]> {
  return db
    .select({ id: items.id, title: items.title, score: itemLinks.score })
    .from(itemLinks)
    .innerJoin(items, eq(items.id, itemLinks.toItemId))
    .where(and(eq(itemLinks.fromItemId, itemId), eq(items.userId, userId)))
    .orderBy(desc(itemLinks.score))
    .limit(limit);
}

/** Ready items that have no chunks yet: processed before indexing existed, or seeded. */
export async function listUnindexedItems(
  db: Database,
  limit = 20,
): Promise<Pick<Item, "id" | "userId" | "title" | "summary" | "cleanText" | "rawText">[]> {
  return db
    .select({
      id: items.id,
      userId: items.userId,
      title: items.title,
      summary: items.summary,
      cleanText: items.cleanText,
      rawText: items.rawText,
    })
    .from(items)
    .where(
      and(
        eq(items.status, "ready"),
        sql`not exists (select 1 from ${chunks} where ${chunks.itemId} = ${items.id})`,
      ),
    )
    .orderBy(desc(items.createdAt))
    .limit(limit);
}
