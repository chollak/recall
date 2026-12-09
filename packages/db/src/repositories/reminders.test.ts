import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../testing/test-db";
import { createItem } from "./items";
import { scheduleReminder } from "./mentions";
import { completeItem } from "./processing";
import {
  claimDueReminders,
  closeReminder,
  listUpcomingReminders,
  releaseReminder,
  snoozeReminder,
} from "./reminders";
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

  it("closes and snoozes only the owner's open reminders", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 778 });
    const other = await upsertTelegramUser(handle.db, { telegramId: 779 });
    const a = await createItem(handle.db, user.id, { type: "note", rawText: "a" });
    const b = await createItem(handle.db, user.id, { type: "note", rawText: "b" });
    await scheduleReminder(handle.db, user.id, a.id, new Date("2099-01-01T09:00:00Z"));
    await scheduleReminder(handle.db, user.id, b.id, new Date("2099-01-02T09:00:00Z"));
    const [ra, rb] = await listUpcomingReminders(handle.db, user.id);
    if (!ra || !rb) throw new Error("reminders missing");

    expect(await closeReminder(handle.db, other.id, ra.id, "done")).toBe(false);
    expect(await closeReminder(handle.db, user.id, ra.id, "done")).toBe(true);
    expect(await closeReminder(handle.db, user.id, ra.id, "cancelled")).toBe(false);
    expect(await snoozeReminder(handle.db, user.id, ra.id, new Date())).toBe(false);

    const later = new Date("2099-02-01T09:00:00Z");
    expect(await snoozeReminder(handle.db, user.id, rb.id, later)).toBe(true);
    const upcoming = await listUpcomingReminders(handle.db, user.id);
    expect(upcoming.map((r) => [r.id, r.remindAt.toISOString()])).toEqual([
      [rb.id, later.toISOString()],
    ]);
  });
});
