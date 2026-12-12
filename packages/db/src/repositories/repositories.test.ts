import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema } from "../index";
import { createTestDb, type TestDb } from "../testing/test-db";
import {
  amendItem,
  countItemsByPara,
  createItem,
  deleteItem,
  findItemBySourceUrl,
  findItemByTelegramMessage,
  getItem,
  listItems,
  retryFailedItem,
  saveTelegramItem,
  setBotReplyId,
  setItemStatus,
} from "./items";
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

  it("lists newest first and pages without gaps", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 4 });
    const day = (d: number) => new Date(Date.UTC(2026, 0, d));
    await createItem(handle.db, user.id, { type: "note", rawText: "one", createdAt: day(1) });
    await createItem(handle.db, user.id, { type: "note", rawText: "two", createdAt: day(2) });
    await createItem(handle.db, user.id, { type: "note", rawText: "three", createdAt: day(3) });
    const first = await listItems(handle.db, user.id, { limit: 2 });
    expect(first.map((i) => i.rawText)).toEqual(["three", "two"]);
    const next = await listItems(handle.db, user.id, { limit: 2, after: first.at(-1) });
    expect(next.map((i) => i.rawText)).toEqual(["one"]);
  });

  it("filters by folder and type and counts folders", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 7 });
    const idea = await createItem(handle.db, user.id, { type: "note", rawText: "idea" });
    const task = await createItem(handle.db, user.id, { type: "note", rawText: "task" });
    await createItem(handle.db, user.id, { type: "note", rawText: "inbox" });
    await handle.db
      .update(schema.items)
      .set({ para: "project", kind: "idea" })
      .where(eq(schema.items.id, idea.id));
    await handle.db
      .update(schema.items)
      .set({ para: "project", kind: "task" })
      .where(eq(schema.items.id, task.id));
    const project = await listItems(handle.db, user.id, { para: "project" });
    expect(project.map((i) => i.rawText).sort()).toEqual(["idea", "task"]);
    const ideas = await listItems(handle.db, user.id, { para: "project", kind: "idea" });
    expect(ideas.map((i) => i.rawText)).toEqual(["idea"]);
    expect(await countItemsByPara(handle.db, user.id)).toEqual({ project: 2, inbox: 1 });
  });

  it("pages items saved at the same moment without losing any", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 6 });
    const same = new Date(Date.UTC(2026, 1, 1));
    for (const text of ["a", "b", "c", "d", "e"]) {
      await createItem(handle.db, user.id, { type: "note", rawText: text, createdAt: same });
    }
    const seen: string[] = [];
    let page = await listItems(handle.db, user.id, { limit: 2 });
    while (page.length > 0) {
      seen.push(...page.map((i) => i.rawText ?? ""));
      page = await listItems(handle.db, user.id, { limit: 2, after: page.at(-1) });
    }
    expect(seen.sort()).toEqual(["a", "b", "c", "d", "e"]);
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

  it("saves one Telegram message once, even when the webhook is retried", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 6 });
    const other = await upsertTelegramUser(handle.db, { telegramId: 7 });
    const input = { type: "note" as const, rawText: "мысль", telegramMessageId: 42 };
    const first = await saveTelegramItem(handle.db, user.id, input);
    const retry = await saveTelegramItem(handle.db, user.id, input);
    expect(first.created).toBe(true);
    expect(retry).toEqual({ item: first.item, created: false });
    // Message ids are per chat, so another user's message 42 is a different item.
    const foreign = await saveTelegramItem(handle.db, other.id, input);
    expect(foreign.created).toBe(true);
    expect(foreign.item.id).not.toBe(first.item.id);
  });

  it("finds the user's own earlier item by its link", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 1601 });
    const other = await upsertTelegramUser(handle.db, { telegramId: 1602 });
    const url = "https://impeccable.style/";
    const saved = await createItem(handle.db, user.id, { type: "link", sourceUrl: url });
    expect((await findItemBySourceUrl(handle.db, user.id, url))?.id).toBe(saved.id);
    expect(await findItemBySourceUrl(handle.db, other.id, url)).toBeUndefined();
    expect(await findItemBySourceUrl(handle.db, user.id, "https://uupm.cc/")).toBeUndefined();
  });
});

describe("amending items", () => {
  it("finds an item by its message or the bot's reply and queues it again", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 8 });
    const stranger = await upsertTelegramUser(handle.db, { telegramId: 9 });
    const { item } = await saveTelegramItem(handle.db, user.id, {
      type: "note",
      rawText: "Состав команды",
      telegramMessageId: 10,
    });
    await setItemStatus(handle.db, item.id, "ready");
    await setBotReplyId(handle.db, user.id, item.id, 11);
    expect((await findItemByTelegramMessage(handle.db, user.id, 10))?.id).toBe(item.id);
    expect((await findItemByTelegramMessage(handle.db, user.id, 11))?.id).toBe(item.id);
    expect(await findItemByTelegramMessage(handle.db, stranger.id, 11)).toBeUndefined();
    expect(await amendItem(handle.db, stranger.id, item.id, "x")).toBeUndefined();
    const amended = await amendItem(handle.db, user.id, item.id, "Состав команды\n\nCredits");
    expect(amended).toMatchObject({ status: "new", rawText: "Состав команды\n\nCredits" });
  });
});

describe("deleting and retrying items", () => {
  it("only touches the owner's items, and retries only failed ones", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 12 });
    const stranger = await upsertTelegramUser(handle.db, { telegramId: 13 });
    const item = await createItem(handle.db, user.id, { type: "note", rawText: "тест" });
    expect(await retryFailedItem(handle.db, user.id, item.id)).toBe(false);
    await setItemStatus(handle.db, item.id, "failed", "boom");
    expect(await retryFailedItem(handle.db, stranger.id, item.id)).toBe(false);
    expect(await retryFailedItem(handle.db, user.id, item.id)).toBe(true);
    expect(await getItem(handle.db, user.id, item.id)).toMatchObject({
      status: "new",
      error: null,
    });
    expect(await deleteItem(handle.db, stranger.id, item.id)).toBe(false);
    expect(await deleteItem(handle.db, user.id, item.id)).toBe(true);
    expect(await getItem(handle.db, user.id, item.id)).toBeUndefined();
  });
});
