import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../testing/test-db";
import { createItem } from "./items";
import { scheduleReminder } from "./mentions";
import { completeItem } from "./processing";
import { claimDueReminders, listUpcomingReminders, releaseReminder } from "./reminders";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("reminders", () => {
  it("claims due reminders once, with what to send and where", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 777 });
    const due = await createItem(handle.db, user.id, { type: "note", rawText: "сырой" });
    await completeItem(handle.db, due, {
      title: "Позвонить",
      summary: "s",
      cleanText: "Позвонить маме",
      tags: [],
    });
    const later = await createItem(handle.db, user.id, { type: "note", rawText: "потом" });
    const now = new Date("2026-12-10T10:00:00Z");
    await scheduleReminder(handle.db, user.id, due.id, new Date("2026-12-10T09:59:00Z"));
    await scheduleReminder(handle.db, user.id, later.id, new Date("2026-12-11T09:00:00Z"));

    const [delivery, ...rest] = await claimDueReminders(handle.db, now);
    expect(rest).toEqual([]);
    expect(delivery).toMatchObject({
      telegramId: 777,
      timezone: "Asia/Tashkent",
      title: "Позвонить",
      text: "Позвонить маме",
    });
    expect(await claimDueReminders(handle.db, now)).toEqual([]);

    // A failed send is retried on the next run.
    await releaseReminder(handle.db, delivery?.reminderId ?? "");
    expect(await claimDueReminders(handle.db, now)).toHaveLength(1);

    expect((await listUpcomingReminders(handle.db, user.id)).map((r) => r.itemId)).toEqual([
      later.id,
    ]);
  });
});
