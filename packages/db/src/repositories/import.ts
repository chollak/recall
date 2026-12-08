import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "../client";
import { items } from "../schema";
import type { NewItem } from "./items";

const BATCH = 200;

/**
 * Saves imported items as `new`; the worker's sweep queues them for processing.
 * Links the user already has (same URL) are skipped, so importing a file twice is harmless.
 */
export async function importItems(
  db: Database,
  userId: string,
  input: Pick<NewItem, "type" | "sourceUrl" | "rawText" | "title" | "createdAt">[],
): Promise<{ created: number; skipped: number }> {
  const urls = [
    ...new Set(input.flatMap((i) => (i.type === "link" && i.sourceUrl ? [i.sourceUrl] : []))),
  ];
  const known = new Set<string>();
  for (let i = 0; i < urls.length; i += BATCH) {
    const rows = await db
      .select({ url: items.sourceUrl })
      .from(items)
      .where(and(eq(items.userId, userId), inArray(items.sourceUrl, urls.slice(i, i + BATCH))));
    for (const row of rows) if (row.url) known.add(row.url);
  }
  const fresh = input.filter((i) => {
    if (i.type !== "link" || !i.sourceUrl) return true;
    if (known.has(i.sourceUrl)) return false;
    known.add(i.sourceUrl);
    return true;
  });
  for (let i = 0; i < fresh.length; i += BATCH) {
    await db.insert(items).values(fresh.slice(i, i + BATCH).map((item) => ({ ...item, userId })));
  }
  return { created: fresh.length, skipped: input.length - fresh.length };
}
