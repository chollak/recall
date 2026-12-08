import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chunks, EMBEDDING_DIMENSIONS } from "../schema";
import { createTestDb, type TestDb } from "../testing/test-db";
import {
  findSimilarItems,
  listRelatedItems,
  listUnindexedItems,
  replaceChunks,
  saveItemLinks,
} from "./embeddings";
import { createItem, setItemStatus } from "./items";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

/** Unit vector pointing mostly along `axis`, tilted by `tilt` toward axis+1. */
function vec(axis: number, tilt = 0): number[] {
  const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  v[axis] = Math.cos(tilt);
  v[axis + 1] = Math.sin(tilt);
  return v;
}

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("embeddings", () => {
  it("finds the user's similar items by best chunk, links them both ways", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 300 });
    const other = await upsertTelegramUser(handle.db, { telegramId: 301 });
    const a = await createItem(handle.db, user.id, { type: "note", title: "A" });
    const near = await createItem(handle.db, user.id, { type: "note", title: "near" });
    const far = await createItem(handle.db, user.id, { type: "note", title: "far" });
    const foreign = await createItem(handle.db, other.id, { type: "note", title: "foreign" });

    await replaceChunks(handle.db, a.id, [{ text: "a", embedding: vec(0) }]);
    await replaceChunks(handle.db, near.id, [
      { text: "off topic", embedding: vec(10) },
      { text: "on topic", embedding: vec(0, 0.3) },
    ]);
    await replaceChunks(handle.db, far.id, [{ text: "far", embedding: vec(20) }]);
    await replaceChunks(handle.db, foreign.id, [{ text: "same", embedding: vec(0) }]);

    const similar = await findSimilarItems(handle.db, user.id, a.id, vec(0));
    expect(similar.map((s) => s.itemId)).toEqual([near.id]);
    expect(similar[0]?.score).toBeCloseTo(Math.cos(0.3), 3);

    await saveItemLinks(handle.db, a.id, similar);
    await saveItemLinks(handle.db, a.id, similar); // idempotent
    expect((await listRelatedItems(handle.db, user.id, near.id)).map((r) => r.title)).toEqual([
      "A",
    ]);
    expect(await listRelatedItems(handle.db, other.id, near.id)).toEqual([]);
  });

  it("replaces chunks instead of appending", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 302 });
    const item = await createItem(handle.db, user.id, { type: "note" });
    await replaceChunks(handle.db, item.id, [
      { text: "1", embedding: vec(0) },
      { text: "2", embedding: vec(1) },
    ]);
    await replaceChunks(handle.db, item.id, [{ text: "3", embedding: vec(2) }]);
    const rows = await handle.db.select().from(chunks).where(eq(chunks.itemId, item.id));
    expect(rows.map((r) => r.text)).toEqual(["3"]);
  });

  it("lists ready items without chunks", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 303 });
    const bare = await createItem(handle.db, user.id, { type: "note", rawText: "x" });
    const indexed = await createItem(handle.db, user.id, { type: "note", rawText: "y" });
    await createItem(handle.db, user.id, { type: "note", rawText: "still new" });
    await setItemStatus(handle.db, bare.id, "ready");
    await setItemStatus(handle.db, indexed.id, "ready");
    await replaceChunks(handle.db, indexed.id, [{ text: "y", embedding: vec(5) }]);
    const ids = (await listUnindexedItems(handle.db, 100)).map((i) => i.id);
    expect(ids).toContain(bare.id);
    expect(ids).not.toContain(indexed.id);
  });
});
