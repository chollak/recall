import { completeItem, createItem, scheduleReminder, upsertTelegramUser } from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { createLogger } from "@recall/observability";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { deliverDueReminders, formatWhen, reminderText } from "./reminders";

let handle: TestDb;
const logger = createLogger({ service: "worker-test", level: "silent" });

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("reminders", () => {
  it("sends due reminders once and retries after a failed send", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 42 });
    const item = await createItem(handle.db, user.id, { type: "note", rawText: "x" });
    await completeItem(handle.db, item, {
      title: "Написать Азизу",
      summary: "s",
      cleanText: "Попросить познакомить с Дилшод.",
      tags: [],
    });
    const now = new Date("2026-12-11T04:00:00Z");
    await scheduleReminder(handle.db, user.id, item.id, now);

    const failing = vi.fn(async () => Promise.reject(new Error("blocked by user")));
    expect(await deliverDueReminders({ db: handle.db, sendMessage: failing, logger }, now)).toBe(0);

    const sendMessage = vi.fn(async () => undefined);
    expect(await deliverDueReminders({ db: handle.db, sendMessage, logger }, now)).toBe(1);
    expect(sendMessage).toHaveBeenCalledWith(
      42,
      "⏰ Напоминание: Написать Азизу\n\nПопросить познакомить с Дилшод.",
      [
        [
          { text: "✅ Готово", data: expect.stringMatching(/^rem:done:[0-9a-f-]{36}$/) },
          { text: "Через час", data: expect.stringMatching(/^rem:hour:/) },
          { text: "Завтра", data: expect.stringMatching(/^rem:day:/) },
        ],
      ],
    );
    expect(await deliverDueReminders({ db: handle.db, sendMessage, logger }, now)).toBe(0);
  });

  it("formats text and time for the user", () => {
    expect(reminderText({ title: "Т", text: "Т" })).toBe("⏰ Напоминание: Т");
    expect(formatWhen(new Date("2026-12-11T04:00:00Z"), "Asia/Tashkent")).toMatch(/11 дек.*09:00/);
  });
});
