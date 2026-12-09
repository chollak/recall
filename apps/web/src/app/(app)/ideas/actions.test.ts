import { createItem, getThought, saveItemThoughts, upsertTelegramUser } from "@recall/db";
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

const { decide, rewordThought, saveTake } = await import("./actions");

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

beforeAll(async () => {
  state.handle = await createTestDb();
  state.userId = (await upsertTelegramUser(state.handle.db, { telegramId: 903 })).id;
}, 30_000);

afterAll(async () => {
  await state.handle?.close();
});

describe("idea actions", () => {
  it("keeps, rewords, takes and dismisses a thought", async () => {
    const db = state.handle?.db;
    const userId = state.userId;
    if (!db || !userId) throw new Error("no test db");
    const item = await createItem(db, userId, { type: "link", sourceUrl: "https://a.b" });
    const [t] = await saveItemThoughts(db, userId, item.id, [
      { title: "Мысль", body: "Тело", quote: null, status: "proposed", embedding: [] },
    ]);
    const thoughtId = t?.id as string;

    await decide(form({ thoughtId, decision: "kept" }));
    expect((await getThought(db, userId, thoughtId))?.status).toBe("kept");

    await rewordThought(form({ thoughtId, title: " Точнее ", body: " Короче " }));
    await saveTake(form({ thoughtId, take: "Проверено на себе" }));
    expect(await getThought(db, userId, thoughtId)).toMatchObject({
      title: "Точнее",
      body: "Короче",
      userTake: "Проверено на себе",
    });

    await decide(form({ thoughtId, decision: "dismissed" }));
    expect((await getThought(db, userId, thoughtId))?.status).toBe("dismissed");
    await expect(decide(form({ thoughtId, decision: "proposed" }))).rejects.toThrow();
  });
});
