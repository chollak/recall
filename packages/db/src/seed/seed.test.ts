import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createItem, listItems } from "../repositories/items";
import { upsertTelegramUser } from "../repositories/users";
import { people, personEdges, reminders } from "../schema";
import { createTestDb, type TestDb } from "../testing/test-db";
import { DEMO_EDGES, DEMO_ITEMS, DEMO_PEOPLE } from "./data";
import { removeDemoData, seedDemoData } from "./seed";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("demo seed", () => {
  it("fills items, people, edges and reminders, and re-runs without duplicates", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 9 });
    const real = await createItem(handle.db, user.id, {
      type: "note",
      rawText: "моя настоящая заметка",
    });
    await seedDemoData(handle.db, user.id);
    const result = await seedDemoData(handle.db, user.id);
    expect(result.items).toBe(DEMO_ITEMS.length);

    const all = await listItems(handle.db, user.id, { limit: 100 });
    expect(all).toHaveLength(DEMO_ITEMS.length + 1);
    expect(all.filter((i) => i.status === "ready")).toHaveLength(DEMO_ITEMS.length);
    expect(await handle.db.select().from(people).where(eq(people.userId, user.id))).toHaveLength(
      DEMO_PEOPLE.length,
    );
    expect(await handle.db.select().from(personEdges)).toHaveLength(DEMO_EDGES.length);
    expect((await handle.db.select().from(reminders)).length).toBe(result.reminders);

    await removeDemoData(handle.db, user.id);
    expect((await listItems(handle.db, user.id)).map((i) => i.id)).toEqual([real.id]);
    expect(await handle.db.select().from(people)).toHaveLength(0);
  });
});
