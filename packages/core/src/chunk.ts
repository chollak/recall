/** ~400 tokens of Russian/English text: small enough to be specific, big enough to keep context. */
export const CHUNK_MAX_CHARS = 1_600;
const OVERLAP_CHARS = 200;

/**
 * Splits text into chunks on paragraph, then sentence, then word boundaries, with a small
 * overlap so a thought cut in two is still findable from either side.
 */
export function chunkText(text: string, maxChars = CHUNK_MAX_CHARS): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const pieces = clean
    .split(/\n{2,}/)
    .flatMap((p) => (p.length <= maxChars ? [p] : p.split(/(?<=[.!?…])\s+/)))
    .flatMap((s) => (s.length <= maxChars ? [s] : hardSplit(s, maxChars)));

  const chunks: string[] = [];
  let current = "";
  for (const piece of pieces) {
    const next = current ? `${current}\n\n${piece}` : piece;
    if (next.length <= maxChars) {
      current = next;
      continue;
    }
    if (current) chunks.push(current);
    const tail = current.slice(-OVERLAP_CHARS);
    const start = tail.indexOf(" ");
    const overlap = start >= 0 ? tail.slice(start + 1) : "";
    current =
      overlap && overlap.length + piece.length + 2 <= maxChars ? `${overlap}\n\n${piece}` : piece;
  }
  if (current) chunks.push(current);
  return chunks;
}

function hardSplit(text: string, maxChars: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > maxChars) {
    const cut = rest.lastIndexOf(" ", maxChars);
    const at = cut > maxChars / 2 ? cut : maxChars;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * Text that gets embedded for a chunk: the item's title and summary go first, so a chunk
 * that never names its topic still lands near queries about it (contextual retrieval).
 */
export function embeddingInput(chunk: string, item: { title: string; summary: string }): string {
  return `${item.title}\n${item.summary}\n\n${chunk}`;
}
