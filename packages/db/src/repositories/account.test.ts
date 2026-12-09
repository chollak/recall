import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedDemoData } from "../seed/seed";
import { createTestDb, type TestDb } from "../testing/test-db";
import { exportUserData, wipeUserData } from "./account";
import { listItems } from "./items";
import { listPeople } from "./people";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("account data", () => {
  it("exports everything of one user, then wipes only that user", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 960 });
    const other = await upsertTelegramUser(handle.db, { telegramId: 961 });
    const seeded = await seedDemoData(handle.db, user.id);
    await seedDemoData(handle.db, other.id);

    const data = await exportUserData(handle.db, user.id);
    expect(data.version).toBe(1);
    expect(data.items).toHaveLength(seeded.items);
    expect(data.people).toHaveLength(seeded.people);
    expect(data.reminders).toHaveLength(seeded.reminders);
    expect(data.items.every((i) => i.tags.includes("демо"))).toBe(true);
    expect(data.connections.length).toBeGreaterThan(0);
    expect(JSON.stringify(data)).not.toContain("embedding");

    expect(await wipeUserData(handle.db, user.id)).toEqual({
      items: seeded.items,
      people: seeded.people,
    });
    const empty = await exportUserData(handle.db, user.id);
    expect([empty.items, empty.people, empty.reminders, empty.connections]).toEqual([
      [],
      [],
      [],
      [],
    ]);
    expect(await listItems(handle.db, other.id, { limit: 100 })).toHaveLength(seeded.items);
    expect(await listPeople(handle.db, other.id)).toHaveLength(seeded.people);
  });
});
