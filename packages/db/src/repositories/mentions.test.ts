import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { itemPeople, people, personEdges, reminders } from "../schema";
import { createTestDb, type TestDb } from "../testing/test-db";
import { createItem } from "./items";
import { linkPeopleToItem, scheduleReminder } from "./mentions";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("mentions", () => {
  it("matches people by first name or alias and creates new ones", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 600 });
    const [aziz] = await handle.db
      .insert(people)
      .values({ userId: user.id, name: "Азиз Каримов", aliases: ["Азизбек"] })
      .returning();
    const item = await createItem(handle.db, user.id, { type: "note" });
    const ids = await linkPeopleToItem(handle.db, user.id, item.id, [
      { name: "азиз", context: "", known: true },
      { name: "Азизбек", context: "", known: true },
      { name: "Лола", context: "дизайнер", known: true },
    ]);
    expect(ids[0]).toBe(aziz?.id);
    expect(ids).toHaveLength(2);
    const [lola] = await handle.db.select().from(people).where(eq(people.name, "Лола"));
    expect(lola).toMatchObject({ notes: "дизайнер", userId: user.id });
    expect(
      await handle.db.select().from(itemPeople).where(eq(itemPeople.itemId, item.id)),
    ).toHaveLength(2);
  });

  it("marks who the user knows and records who knows whom once", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 602 });
    const [bobur] = await handle.db
      .insert(people)
      .values({ userId: user.id, name: "Бобур", knownDirectly: false })
      .returning();
    const item = await createItem(handle.db, user.id, { type: "note" });
    const mentioned = [
      { name: "Азиз Каримов", context: "", known: true },
      { name: "Бобур", context: "", known: true },
      { name: "Дилшод", context: "друг Азиза", known: false },
    ];
    const relations = [
      { a: "Азиз", b: "Дилшод", relation: "друзья" },
      { a: "Дилшод", b: "Азиз Каримов", relation: "дубль" },
      { a: "Азиз", b: "Незнакомец", relation: "?" },
    ];
    const [aziz, , dilshod] = await linkPeopleToItem(
      handle.db,
      user.id,
      item.id,
      mentioned,
      relations,
    );
    await linkPeopleToItem(handle.db, user.id, item.id, mentioned, relations);
    const rows = await handle.db.select().from(people).where(eq(people.userId, user.id));
    const known = Object.fromEntries(rows.map((p) => [p.name, p.knownDirectly]));
    expect(known).toEqual({ "Азиз Каримов": true, Бобур: true, Дилшод: false });
    expect(bobur).toBeDefined();
    const edges = await handle.db
      .select()
      .from(personEdges)
      .where(eq(personEdges.fromPersonId, aziz ?? ""));
    expect(edges).toMatchObject([{ toPersonId: dilshod, relation: "друзья" }]);
  });

  it("keeps one pending reminder per item", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 601 });
    const item = await createItem(handle.db, user.id, { type: "note" });
    await scheduleReminder(handle.db, user.id, item.id, new Date("2026-12-11T04:00:00Z"));
    await scheduleReminder(handle.db, user.id, item.id, new Date("2026-12-12T04:00:00Z"));
    const rows = await handle.db.select().from(reminders).where(eq(reminders.itemId, item.id));
    expect(rows.map((r) => r.remindAt.toISOString())).toEqual(["2026-12-12T04:00:00.000Z"]);
  });
});
