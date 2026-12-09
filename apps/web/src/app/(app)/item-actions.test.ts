import { createItem, getItem, setItemStatus, upsertTelegramUser } from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { createLogger } from "@recall/observability";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state: { handle?: TestDb; userId?: string } = {};

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/session", () => ({ requireUser: async () => ({ id: state.userId }) }));
vi.mock("@/server/runtime", () => ({
  getDb: () => ({ db: state.handle?.db }),
  getLogger: () => createLogger({ service: "web-test", level: "silent" }),
}));

const { removeItem, retryItem } = await import("./item-actions");

const form = (itemId: string) => {
  const data = new FormData();
  data.set("itemId", itemId);
  return data;
};

beforeAll(async () => {
  state.handle = await createTestDb();
  state.userId = (await upsertTelegramUser(state.handle.db, { telegramId: 902 })).id;
}, 30_000);

afterAll(async () => {
  await state.handle?.close();
});

describe("item actions", () => {
  it("retries a failed record and deletes it", async () => {
    const db = state.handle?.db;
    const userId = state.userId;
    if (!db || !userId) throw new Error("no test db");
    const item = await createItem(db, userId, { type: "note", rawText: "тест" });
    await setItemStatus(db, item.id, "failed", "boom");
    await retryItem(form(item.id));
    expect((await getItem(db, userId, item.id))?.status).toBe("new");
    await removeItem(form(item.id));
    expect(await getItem(db, userId, item.id)).toBeUndefined();
    await expect(removeItem(form("not-a-uuid"))).rejects.toThrow();
  });
});
