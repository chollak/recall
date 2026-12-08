import type { AiProvider } from "@recall/ai";
import { chunkText, embeddingInput } from "@recall/core/chunk";
import { type Database, findSimilarItems, replaceChunks, saveItemLinks } from "@recall/db";

/** Below this cosine similarity two notes are rarely about the same thing for this model. */
export const RELATED_MIN_SCORE = 0.55;
const RELATED_LIMIT = 5;

function meanUnit(vectors: number[][]): number[] {
  const first = vectors[0];
  if (!first) return [];
  const sum = first.map((_, i) => vectors.reduce((acc, v) => acc + (v[i] ?? 0), 0));
  const norm = Math.hypot(...sum) || 1;
  return sum.map((x) => x / norm);
}

/**
 * Chunks and embeds an item, then links it to the user's closest items.
 * Returns how many related items were found.
 */
export async function indexItem(
  deps: { db: Database; ai: AiProvider },
  item: { id: string; userId: string; title: string; summary: string; text: string },
): Promise<number> {
  const pieces = chunkText(item.text);
  const texts = pieces.length > 0 ? pieces : [item.summary];
  const vectors = await deps.ai.embed(
    texts.map((t) => embeddingInput(t, item)),
    { purpose: "embed_item", userId: item.userId },
  );
  await replaceChunks(
    deps.db,
    item.id,
    texts.map((text, i) => ({ text, embedding: vectors[i] ?? [] })),
  );
  const related = await findSimilarItems(deps.db, item.userId, item.id, meanUnit(vectors), {
    limit: RELATED_LIMIT,
    minScore: RELATED_MIN_SCORE,
  });
  await saveItemLinks(deps.db, item.id, related);
  return related.length;
}
