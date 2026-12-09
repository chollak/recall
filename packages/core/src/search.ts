import type { AiProvider } from "@recall/ai";
import {
  type Database,
  getItemsByIds,
  type Item,
  type ItemFilter,
  searchChunksByText,
  searchChunksByVector,
  type VectorHit,
} from "@recall/db";

/** RRF constant from the original paper; dampens the gap between rank 1 and rank 2. */
const RRF_K = 60;

/**
 * Reciprocal Rank Fusion: merges ranked id lists by position, not by score, so the
 * incomparable cosine and ts_rank scores never have to be normalised.
 */
export function reciprocalRankFusion(
  lists: string[][],
  k = RRF_K,
): { id: string; score: number }[] {
  const scores = new Map<string, number>();
  for (const list of lists) {
    for (const [rank, id] of list.entries()) {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1));
    }
  }
  return [...scores].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score);
}

/**
 * Embedding search always returns the nearest items, even when nothing is about the query.
 * Keep a vector hit only if it is close in absolute terms and not far behind the best one;
 * exact-word hits are kept regardless. Tuned for text-embedding-3-small, where unrelated
 * Russian texts sit around 0.1–0.25 similarity and on-topic ones above 0.3.
 */
export const MIN_SIMILARITY = 0.3;
export const MAX_GAP_FROM_BEST = 0.12;

export function relevantVectorHits(hits: VectorHit[]): VectorHit[] {
  const best = Math.max(...hits.map((h) => h.similarity));
  return hits.filter(
    (h) => h.similarity >= MIN_SIMILARITY && h.similarity >= best - MAX_GAP_FROM_BEST,
  );
}

export interface SearchResult {
  item: Item;
  /** The chunk that matched best, to show why the item was found. */
  snippet: string;
  score: number;
}

/** Hybrid search over the user's base: meaning (embeddings) + exact words (full-text), fused with RRF. */
export async function searchItems(
  deps: { db: Database; ai: AiProvider },
  userId: string,
  query: string,
  limit = 20,
  filter: ItemFilter = {},
): Promise<SearchResult[]> {
  const q = query.trim();
  if (!q) return [];
  const [embedding] = await deps.ai.embed([q], { purpose: "search_query", userId });
  const [nearest, byText] = await Promise.all([
    embedding ? searchChunksByVector(deps.db, userId, embedding, 30, filter) : Promise.resolve([]),
    searchChunksByText(deps.db, userId, q, 30, filter),
  ]);
  const byVector = relevantVectorHits(nearest);
  const fused = reciprocalRankFusion([
    byVector.map((h) => h.itemId),
    byText.map((h) => h.itemId),
  ]).slice(0, limit);
  const snippets = new Map<string, string>();
  // Prefer the full-text chunk as the snippet: it contains the words the user typed.
  for (const hit of [...byVector, ...byText]) snippets.set(hit.itemId, hit.text);
  const found = new Map(
    (
      await getItemsByIds(
        deps.db,
        userId,
        fused.map((f) => f.id),
      )
    ).map((i) => [i.id, i]),
  );
  return fused.flatMap(({ id, score }) => {
    const item = found.get(id);
    return item ? [{ item, snippet: snippets.get(id) ?? "", score }] : [];
  });
}
