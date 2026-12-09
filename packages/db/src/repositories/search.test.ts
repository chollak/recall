import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMBEDDING_DIMENSIONS } from "../schema";
import { createTestDb, type TestDb } from "../testing/test-db";
import { replaceChunks } from "./embeddings";
import { createItem, listItems } from "./items";
import { completeItem } from "./processing";
import { getItemsByIds, searchChunksByText, searchChunksByVector } from "./search";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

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

describe("search", () => {
  it("ranks by vector and by text, one best chunk per item, only the user's", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 400 });
    const other = await upsertTelegramUser(handle.db, { telegramId: 401 });
    const a = await createItem(handle.db, user.id, { type: "note", title: "A" });
    const b = await createItem(handle.db, user.id, { type: "note", title: "B" });
    const foreign = await createItem(handle.db, other.id, { type: "note" });
    await replaceChunks(handle.db, a.id, [
      { text: "pgvector индекс HNSW", embedding: vec(0, 0.4) },
      { text: "второй кусок про HNSW", embedding: vec(0, 0.1) },
    ]);
    await replaceChunks(handle.db, b.id, [{ text: "рецепт плова", embedding: vec(0, 0.8) }]);
    await replaceChunks(handle.db, foreign.id, [{ text: "HNSW у соседа", embedding: vec(0) }]);

    const byVector = await searchChunksByVector(handle.db, user.id, vec(0));
    expect(byVector.map((h) => h.itemId)).toEqual([a.id, b.id]);
    expect(byVector[0]?.text).toBe("второй кусок про HNSW");

    const byText = await searchChunksByText(handle.db, user.id, "hnsw");
    expect(byText.map((h) => h.itemId)).toEqual([a.id]);
    expect(await searchChunksByText(handle.db, user.id, "плова")).toHaveLength(1);
    expect(await searchChunksByText(handle.db, user.id, "")).toEqual([]);

    expect((await getItemsByIds(handle.db, user.id, [a.id, foreign.id])).map((i) => i.id)).toEqual([
      a.id,
    ]);
  });

  it("narrows search and the feed by type, kind, tag and date", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 402 });
    const link = await createItem(handle.db, user.id, {
      type: "link",
      sourceUrl: "https://x.dev",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });
    const note = await createItem(handle.db, user.id, { type: "note" });
    await completeItem(handle.db, link, {
      title: "L",
      summary: "",
      cleanText: "",
      tags: ["поиск"],
      kind: "note",
      para: "resource",
    });
    await completeItem(handle.db, note, {
      title: "N",
      summary: "",
      cleanText: "",
      tags: ["идеи"],
      kind: "idea",
      para: "inbox",
    });
    await replaceChunks(handle.db, link.id, [{ text: "поиск по смыслу", embedding: vec(0) }]);
    await replaceChunks(handle.db, note.id, [{ text: "поиск идей", embedding: vec(0, 0.1) }]);

    const ids = (hits: { itemId: string }[]) => hits.map((h) => h.itemId);
    expect(
      ids(await searchChunksByText(handle.db, user.id, "поиск", 30, { type: "note" })),
    ).toEqual([note.id]);
    expect(
      ids(await searchChunksByVector(handle.db, user.id, vec(0), 30, { tag: "поиск" })),
    ).toEqual([link.id]);
    expect(
      ids(
        await searchChunksByText(handle.db, user.id, "поиск", 30, {
          since: new Date("2026-06-01"),
        }),
      ),
    ).toEqual([note.id]);
    expect((await listItems(handle.db, user.id, { kind: "idea" })).map((i) => i.id)).toEqual([
      note.id,
    ]);
    expect(await listItems(handle.db, user.id, { tag: "нет" })).toEqual([]);
  });
});
