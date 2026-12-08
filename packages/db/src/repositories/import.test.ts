import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../testing/test-db";
import { importItems } from "./import";
import { createItem, listItems } from "./items";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("importItems", () => {
  it("saves new items and skips links the user already has", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 701 });
    const other = await upsertTelegramUser(handle.db, { telegramId: 702 });
    await createItem(handle.db, user.id, { type: "link", sourceUrl: "https://a.example/" });
    await createItem(handle.db, other.id, { type: "link", sourceUrl: "https://b.example/" });
    const at = new Date("2024-01-01T00:00:00Z");
    const batch = [
      {
        type: "link" as const,
        sourceUrl: "https://a.example/",
        rawText: null,
        title: "A",
        createdAt: at,
      },
      {
        type: "link" as const,
        sourceUrl: "https://b.example/",
        rawText: null,
        title: "B",
        createdAt: at,
      },
      {
        type: "link" as const,
        sourceUrl: "https://b.example/",
        rawText: null,
        title: "B2",
        createdAt: at,
      },
      { type: "note" as const, sourceUrl: null, rawText: "мысль", title: null, createdAt: at },
    ];

    expect(await importItems(handle.db, user.id, batch)).toEqual({ created: 2, skipped: 2 });
    expect(await importItems(handle.db, user.id, batch.slice(0, 3))).toEqual({
      created: 0,
      skipped: 3,
    });
    const saved = await listItems(handle.db, user.id, { limit: 10 });
    expect(saved).toHaveLength(3);
    expect(saved.find((i) => i.title === "B")).toMatchObject({ status: "new", createdAt: at });
  });
});
