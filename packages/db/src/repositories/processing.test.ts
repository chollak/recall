import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema } from "../index";
import { createTestDb, type TestDb } from "../testing/test-db";
import { createItem, getItem } from "./items";
import {
  claimItem,
  completeItem,
  listItemTagNames,
  listStaleNewItemIds,
  listTagsForItems,
  listUserTagNames,
  recordAiCall,
  releaseItem,
  releaseStuckItems,
} from "./processing";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

const analysis = (tags: string[]) => ({ title: "T", summary: "S", cleanText: "C", tags });

describe("processing", () => {
  it("claims an item once, so a duplicate job does nothing", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 100 });
    const item = await createItem(handle.db, user.id, { type: "note", rawText: "x" });
    expect((await claimItem(handle.db, item.id))?.status).toBe("processing");
    expect(await claimItem(handle.db, item.id)).toBeUndefined();
    await releaseItem(handle.db, item.id);
    expect((await getItem(handle.db, user.id, item.id))?.status).toBe("new");
  });

  it("saves the result with tags shared across the user's items", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 101 });
    const a = await createItem(handle.db, user.id, { type: "note", rawText: "a" });
    const b = await createItem(handle.db, user.id, { type: "note", rawText: "b" });
    await completeItem(handle.db, a, analysis(["ии", "поиск"]));
    await completeItem(handle.db, b, analysis(["ии"]));
    expect(await getItem(handle.db, user.id, a.id)).toMatchObject({
      status: "ready",
      title: "T",
      summary: "S",
      cleanText: "C",
    });
    expect(await listItemTagNames(handle.db, user.id, a.id)).toEqual(["ии", "поиск"]);
    // Most used first.
    expect(await listUserTagNames(handle.db, user.id)).toEqual(["ии", "поиск"]);
    const other = await upsertTelegramUser(handle.db, { telegramId: 102 });
    expect(await listUserTagNames(handle.db, other.id)).toEqual([]);
    const byItem = await listTagsForItems(handle.db, user.id, [a.id, b.id]);
    expect(Object.fromEntries(byItem)).toEqual({ [a.id]: ["ии", "поиск"], [b.id]: ["ии"] });
    expect((await listTagsForItems(handle.db, other.id, [a.id])).size).toBe(0);
  });

  it("finds stale new items of the requested types only", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 103 });
    const old = new Date(Date.now() - 10 * 60_000);
    const link = await createItem(handle.db, user.id, { type: "link", createdAt: old });
    await createItem(handle.db, user.id, { type: "voice", createdAt: old });
    await createItem(handle.db, user.id, { type: "link" });
    const ids = await listStaleNewItemIds(handle.db, {
      olderThan: new Date(Date.now() - 60_000),
      types: ["link"],
    });
    expect(ids).toContain(link.id);
    expect(ids).toHaveLength(1);
  });

  it("puts items stuck in processing back to new", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 7101 });
    const stuck = await createItem(handle.db, user.id, { type: "note", rawText: "a" });
    const busy = await createItem(handle.db, user.id, { type: "note", rawText: "b" });
    await claimItem(handle.db, stuck.id);
    await claimItem(handle.db, busy.id);
    await handle.db
      .update(schema.items)
      .set({ updatedAt: new Date(Date.now() - 20 * 60_000) })
      .where(eq(schema.items.id, stuck.id));
    expect(await releaseStuckItems(handle.db, new Date(Date.now() - 10 * 60_000))).toBe(1);
    expect((await claimItem(handle.db, stuck.id))?.id).toBe(stuck.id);
    expect(await claimItem(handle.db, busy.id)).toBeUndefined();
  });

  it("records AI cost with six decimals", async () => {
    await recordAiCall(handle.db, {
      userId: null,
      purpose: "test",
      model: "gpt-6-luna",
      tokensIn: 10,
      tokensOut: 5,
      costUsd: 0.0000123,
      latencyMs: 42,
    });
    const [row] = await handle.db.select().from(schema.aiCalls);
    expect(row).toMatchObject({ purpose: "test", costUsd: "0.000012", latencyMs: 42 });
  });
});
