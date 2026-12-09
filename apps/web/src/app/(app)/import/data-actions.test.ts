import { listItems, seedDemoData, upsertTelegramUser } from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { createLogger } from "@recall/observability";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state: { handle?: TestDb; userId?: string } = {};

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("@/server/session", () => ({ requireUser: async () => ({ id: state.userId }) }));
vi.mock("@/server/runtime", () => ({
  getDb: () => ({ db: state.handle?.db }),
  getLogger: () => createLogger({ service: "web-test", level: "silent" }),
}));

const { wipeData } = await import("./data-actions");

const form = (confirm: string) => {
  const data = new FormData();
  data.set("confirm", confirm);
  return data;
};

beforeAll(async () => {
  state.handle = await createTestDb();
  state.userId = (await upsertTelegramUser(state.handle.db, { telegramId: 904 })).id;
}, 30_000);

afterAll(async () => {
  await state.handle?.close();
});

describe("wipe data", () => {
  it("needs the confirm word, then deletes everything", async () => {
    const db = state.handle?.db;
    const userId = state.userId;
    if (!db || !userId) throw new Error("no test db");
    await seedDemoData(db, userId);
    await expect(wipeData(form("да"))).rejects.toThrow("redirect /import?wipe=confirm");
    expect((await listItems(db, userId)).length).toBeGreaterThan(0);
    await expect(wipeData(form(" Удалить "))).rejects.toThrow("redirect /import?wipe=done");
    expect(await listItems(db, userId)).toEqual([]);
  });
});
