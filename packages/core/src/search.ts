import type { AiProvider } from "@recall/ai";
import {
  type Database,
  getItemsByIds,
  type Item,
  searchChunksByText,
  searchChunksByVector,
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
): Promise<SearchResult[]> {
  const q = query.trim();
  if (!q) return [];
  const [embedding] = await deps.ai.embed([q], { purpose: "search_query", userId });
  const [byVector, byText] = await Promise.all([
    embedding ? searchChunksByVector(deps.db, userId, embedding) : Promise.resolve([]),
    searchChunksByText(deps.db, userId, q),
  ]);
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
