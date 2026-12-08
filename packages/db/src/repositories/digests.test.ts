import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../testing/test-db";
import {
  claimDigest,
  completeDigest,
  listDigestRecipients,
  listDigests,
  listItemsForDigest,
  releaseDigest,
} from "./digests";
import { createItem } from "./items";
import { completeItem } from "./processing";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("digests", () => {
  it("claims a week once, releases on failure and lists sent digests", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 501 });
    expect(await listDigestRecipients(handle.db)).toContainEqual({
      userId: user.id,
      telegramId: 501,
      timezone: "Asia/Tashkent",
    });
    const week = new Date("2026-12-06T19:00:00Z");

    const first = await claimDigest(handle.db, user.id, week);
    expect(first).not.toBeNull();
    expect(await claimDigest(handle.db, user.id, week)).toBeNull();

    await releaseDigest(handle.db, user.id, first as string);
    const second = await claimDigest(handle.db, user.id, week);
    expect(second).not.toBeNull();
    await completeDigest(handle.db, user.id, second as string, {
      text: "Итоги",
      itemCount: 3,
      sentAt: new Date(),
    });
    expect(await listDigests(handle.db, user.id)).toMatchObject([{ text: "Итоги", itemCount: 3 }]);
  });

  it("lists only ready items of the user in the range", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 502 });
    const other = await upsertTelegramUser(handle.db, { telegramId: 503 });
    const ready = await createItem(handle.db, user.id, { type: "note", rawText: "a" });
    await completeItem(handle.db, ready, {
      title: "Готово",
      summary: "s",
      cleanText: "x",
      tags: [],
    });
    await createItem(handle.db, user.id, { type: "note", rawText: "ещё в работе" });
    const foreign = await createItem(handle.db, other.id, { type: "note", rawText: "b" });
    await completeItem(handle.db, foreign, {
      title: "Чужое",
      summary: "s",
      cleanText: "x",
      tags: [],
    });

    const now = Date.now();
    const range = { from: new Date(now - 60_000), to: new Date(now + 60_000) };
    expect(await listItemsForDigest(handle.db, user.id, range)).toMatchObject([
      { id: ready.id, title: "Готово" },
    ]);
    const past = { from: new Date(now - 120_000), to: new Date(now - 60_000) };
    expect(await listItemsForDigest(handle.db, user.id, past)).toEqual([]);
  });
});
