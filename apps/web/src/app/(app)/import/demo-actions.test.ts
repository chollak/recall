import { createItem, listPeople, schema, upsertTelegramUser } from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { createLogger } from "@recall/observability";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state: { handle?: TestDb; userId?: string } = {};

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/server/session", () => ({ requireUser: async () => ({ id: state.userId }) }));
vi.mock("@/server/runtime", () => ({
  getDb: () => ({ db: state.handle?.db }),
  getLogger: () => createLogger({ service: "web-test", level: "silent" }),
}));

const { addDemo, removeDemo } = await import("./demo-actions");

beforeAll(async () => {
  state.handle = await createTestDb();
  state.userId = (await upsertTelegramUser(state.handle.db, { telegramId: 901 })).id;
}, 30_000);

afterAll(async () => {
  await state.handle?.close();
});

describe("demo actions", () => {
  it("adds demo records and removes only them", async () => {
    const db = state.handle?.db;
    const userId = state.userId;
    if (!db || !userId) throw new Error("no test db");
    const own = await createItem(db, userId, { type: "note", rawText: "моя заметка" });
    await db.insert(schema.people).values({ userId, name: "Мой друг" });

    await addDemo();
    await addDemo();
    const items = await db.select().from(schema.items).where(eq(schema.items.userId, userId));
    expect(items.length).toBeGreaterThan(5);
    expect((await listPeople(db, userId)).length).toBeGreaterThan(3);

    await removeDemo();
    const left = await db.select().from(schema.items).where(eq(schema.items.userId, userId));
    expect(left.map((i) => i.id)).toEqual([own.id]);
    expect((await listPeople(db, userId)).map((p) => p.name)).toEqual(["Мой друг"]);
  });
});
