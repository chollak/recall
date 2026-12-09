import {
  createItem,
  listUpcomingReminders,
  scheduleReminder,
  upsertTelegramUser,
} from "@recall/db";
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

const { updateReminder } = await import("./reminder-actions");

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

describe("reminder actions", () => {
  it("moves a reminder a day later, then marks it done", async () => {
    const db = state.handle?.db;
    const userId = state.userId;
    if (!db || !userId) throw new Error("no test db");
    const item = await createItem(db, userId, { type: "note", rawText: "позвонить" });
    const at = new Date("2099-01-01T09:00:00Z");
    await scheduleReminder(db, userId, item.id, at);
    const [reminder] = await listUpcomingReminders(db, userId);
    if (!reminder) throw new Error("no reminder");

    await updateReminder(
      form({ reminderId: reminder.id, action: "tomorrow", remindAt: String(at.getTime()) }),
    );
    expect((await listUpcomingReminders(db, userId))[0]?.remindAt.toISOString()).toBe(
      "2099-01-02T09:00:00.000Z",
    );
    await updateReminder(form({ reminderId: reminder.id, action: "done" }));
    expect(await listUpcomingReminders(db, userId)).toEqual([]);
    await expect(updateReminder(form({ reminderId: reminder.id, action: "x" }))).rejects.toThrow();
  });
});
