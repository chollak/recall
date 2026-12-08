import { FakeAiProvider } from "@recall/ai";
import { createItem, listRelatedItems, upsertTelegramUser } from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { indexItem } from "./index-item";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("indexItem", () => {
  it("embeds chunks with item context and links near-duplicates only", async () => {
    const ai = new FakeAiProvider();
    const deps = { db: handle.db, ai };
    const user = await upsertTelegramUser(handle.db, { telegramId: 1 });
    const meta = { title: "Поиск", summary: "Про поиск" };
    const a = await createItem(handle.db, user.id, { type: "note" });
    const b = await createItem(handle.db, user.id, { type: "note" });
    const c = await createItem(handle.db, user.id, { type: "note" });

    // The fake embeds equal texts to equal vectors and different texts to ~orthogonal ones.
    await indexItem(deps, { ...a, ...meta, text: "векторный поиск" });
    expect(await indexItem(deps, { ...b, ...meta, text: "векторный поиск" })).toBe(1);
    expect(await indexItem(deps, { ...c, title: "Рецепт", summary: "Плов", text: "плов" })).toBe(0);

    expect((await listRelatedItems(handle.db, user.id, a.id)).map((r) => r.id)).toEqual([b.id]);
    expect(ai.calls.at(-1)).toMatchObject({ method: "embed", purpose: "embed_item" });
  });
});
