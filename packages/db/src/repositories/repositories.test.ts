import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema } from "../index";
import { createTestDb, type TestDb } from "../testing/test-db";
import { createItem, getItem, listItems, setItemStatus } from "./items";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("migrations", () => {
  it("enable pgvector and pg_trgm", async () => {
    const rows = await handle.db.execute<{ extname: string }>(
      sql`select extname from pg_extension order by extname`,
    );
    const names = rows.rows.map((r) => r.extname);
    expect(names).toEqual(expect.arrayContaining(["pg_trgm", "vector"]));
  });

  it("fill the full-text column of chunks automatically", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 900 });
    const item = await createItem(handle.db, user.id, { type: "note", rawText: "x" });
    await handle.db.insert(schema.chunks).values({ itemId: item.id, idx: 0, text: "Привет мир" });
    const rows = await handle.db.execute<{ hit: boolean }>(
      sql`select tsv @@ plainto_tsquery('simple', 'привет') as hit from chunks where item_id = ${item.id}`,
    );
    expect(rows.rows[0]?.hit).toBe(true);
  });
});

describe("users", () => {
  it("upsertTelegramUser is idempotent and updates the display name", async () => {
    const a = await upsertTelegramUser(handle.db, { telegramId: 42, displayName: "Old" });
    const b = await upsertTelegramUser(handle.db, { telegramId: 42, displayName: "New" });
    expect(b.id).toBe(a.id);
    expect(b.displayName).toBe("New");
    expect(b.timezone).toBe("Asia/Tashkent");
    expect(b.plan).toBe("free");
  });
});

describe("items", () => {
  it("creates items in the inbox with status new", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 1 });
    const item = await createItem(handle.db, user.id, {
      type: "link",
      sourceUrl: "https://example.com",
    });
    expect(item).toMatchObject({ status: "new", para: "inbox", userId: user.id });
  });

  it("never returns another user's item", async () => {
    const owner = await upsertTelegramUser(handle.db, { telegramId: 2 });
    const stranger = await upsertTelegramUser(handle.db, { telegramId: 3 });
    const item = await createItem(handle.db, owner.id, { type: "note", rawText: "secret" });
    expect(await getItem(handle.db, owner.id, item.id)).toBeDefined();
    expect(await getItem(handle.db, stranger.id, item.id)).toBeUndefined();
    expect(await listItems(handle.db, stranger.id)).toHaveLength(0);
  });

  it("lists newest first and pages with `before`", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 4 });
    for (const text of ["one", "two", "three"]) {
      await createItem(handle.db, user.id, { type: "note", rawText: text });
    }
    const first = await listItems(handle.db, user.id, { limit: 2 });
    expect(first.map((i) => i.rawText)).toEqual(["three", "two"]);
    const next = await listItems(handle.db, user.id, { limit: 2, before: first[1]?.createdAt });
    expect(next.map((i) => i.rawText)).toEqual(["one"]);
  });

  it("records the error only for failed items", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 5 });
    const item = await createItem(handle.db, user.id, { type: "link", sourceUrl: "https://x.y" });
    await setItemStatus(handle.db, item.id, "failed", "timeout");
    expect(await getItem(handle.db, user.id, item.id)).toMatchObject({
      status: "failed",
      error: "timeout",
    });
    await setItemStatus(handle.db, item.id, "ready");
    expect(await getItem(handle.db, user.id, item.id)).toMatchObject({
      status: "ready",
      error: null,
    });
  });
});
