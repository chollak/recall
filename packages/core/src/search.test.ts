import { FakeAiProvider } from "@recall/ai";
import { completeItem, createItem, replaceChunks, upsertTelegramUser } from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { reciprocalRankFusion, searchItems } from "./search";

describe("reciprocalRankFusion", () => {
  it("rewards items that rank well in both lists", () => {
    const fused = reciprocalRankFusion([
      ["a", "b", "c"],
      ["b", "d"],
    ]);
    expect(fused.map((f) => f.id)).toEqual(["b", "a", "d", "c"]);
  });
});

describe("searchItems", () => {
  let handle: TestDb;
  beforeAll(async () => {
    handle = await createTestDb();
  }, 30_000);
  afterAll(async () => {
    await handle.close();
  });

  it("finds by meaning and by exact word, with a snippet", async () => {
    const ai = new FakeAiProvider();
    const user = await upsertTelegramUser(handle.db, { telegramId: 1 });
    const meaning = await createItem(handle.db, user.id, { type: "note" });
    const word = await createItem(handle.db, user.id, { type: "note" });
    await completeItem(handle.db, meaning, { title: "M", summary: "s", cleanText: "c", tags: [] });
    await completeItem(handle.db, word, { title: "W", summary: "s", cleanText: "c", tags: [] });
    // The fake embeds the query to the same vector as a chunk with identical text.
    const [same] = await ai.embed(["второй мозг"], { purpose: "t" });
    const [unrelated] = await ai.embed(["что-то другое"], { purpose: "t" });
    await replaceChunks(handle.db, meaning.id, [{ text: "заметки и PKM", embedding: same ?? [] }]);
    await replaceChunks(handle.db, word.id, [
      { text: "книга второй мозг", embedding: unrelated ?? [] },
    ]);

    const results = await searchItems({ db: handle.db, ai }, user.id, "второй мозг");
    expect(results.map((r) => r.item.title).sort()).toEqual(["M", "W"]);
    expect(results.find((r) => r.item.id === word.id)?.snippet).toBe("книга второй мозг");
    expect(await searchItems({ db: handle.db, ai }, user.id, "   ")).toEqual([]);
  });
});
