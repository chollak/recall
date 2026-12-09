import { loadPeopleGraph, upsertTelegramUser } from "@recall/db";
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

const { addDemoFamily, dropDemoFamily } = await import("./actions");

beforeAll(async () => {
  state.handle = await createTestDb();
  state.userId = (await upsertTelegramUser(state.handle.db, { telegramId: 902 })).id;
}, 30_000);

afterAll(async () => {
  await state.handle?.close();
});

describe("demo family actions", () => {
  it("adds and removes the signed-in user's demo family", async () => {
    const db = state.handle?.db;
    const userId = state.userId;
    if (!db || !userId) throw new Error("no test db");
    await addDemoFamily();
    expect((await loadPeopleGraph(db, userId)).nodes.length).toBeGreaterThan(10);
    await dropDemoFamily();
    expect((await loadPeopleGraph(db, userId)).nodes).toHaveLength(0);
  });
});
