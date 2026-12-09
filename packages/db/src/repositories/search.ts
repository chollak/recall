import { and, asc, cosineDistance, desc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../client";
import { chunks, items } from "../schema";
import { type Item, type ItemFilter, itemFilterSql } from "./items";

export interface ChunkHit {
  itemId: string;
  chunkId: string;
  text: string;
}

export interface VectorHit extends ChunkHit {
  /** Cosine similarity to the query, 1 = same direction. */
  similarity: number;
}

/** Best chunk per item by cosine distance to the query vector, closest first. */
export async function searchChunksByVector(
  db: Database,
  userId: string,
  embedding: number[],
  limit = 30,
  filter: ItemFilter = {},
): Promise<VectorHit[]> {
  const distance = cosineDistance(chunks.embedding, embedding);
  const rows = await db
    .selectDistinctOn([chunks.itemId], {
      itemId: chunks.itemId,
      chunkId: chunks.id,
      text: chunks.text,
      distance: sql<number>`${distance}`,
    })
    .from(chunks)
    .innerJoin(items, eq(items.id, chunks.itemId))
    .where(and(...itemFilterSql(userId, filter)))
    .orderBy(chunks.itemId, asc(distance));
  return rows
    .sort((a, b) => Number(a.distance) - Number(b.distance))
    .slice(0, limit)
    .map(({ itemId, chunkId, text, distance }) => ({
      itemId,
      chunkId,
      text,
      similarity: 1 - Number(distance),
    }));
}

/**
 * Best chunk per item by full-text rank. `simple` config: no stemming, so it works the same
 * for Russian and English and catches exact names, numbers and terms the vector side blurs.
 */
export async function searchChunksByText(
  db: Database,
  userId: string,
  query: string,
  limit = 30,
  filter: ItemFilter = {},
): Promise<ChunkHit[]> {
  const tsQuery = sql`websearch_to_tsquery('simple', ${query})`;
  const rank = sql<number>`ts_rank(${chunks.tsv}, ${tsQuery})`;
  const rows = await db
    .selectDistinctOn([chunks.itemId], {
      itemId: chunks.itemId,
      chunkId: chunks.id,
      text: chunks.text,
      rank,
    })
    .from(chunks)
    .innerJoin(items, eq(items.id, chunks.itemId))
    .where(and(...itemFilterSql(userId, filter), sql`${chunks.tsv} @@ ${tsQuery}`))
    .orderBy(chunks.itemId, desc(rank));
  return rows
    .sort((a, b) => Number(b.rank) - Number(a.rank))
    .slice(0, limit)
    .map(({ itemId, chunkId, text }) => ({ itemId, chunkId, text }));
}

/** Loads items by id for the user, in no particular order. */
export async function getItemsByIds(db: Database, userId: string, ids: string[]): Promise<Item[]> {
  if (ids.length === 0) return [];
  return db
    .select()
    .from(items)
    .where(and(eq(items.userId, userId), inArray(items.id, ids)));
}
