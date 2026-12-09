import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { itemPeople, people } from "../schema";
import { seedDemoData } from "../seed/seed";
import { createTestDb, type TestDb } from "../testing/test-db";
import { createItem } from "./items";
import {
  connectOwnPeople,
  createPerson,
  deletePerson,
  findIntroPath,
  getPerson,
  listConnections,
  listItemsForPerson,
  listPeople,
  listPeopleForItem,
  mergePeople,
  setPersonKnown,
  updatePerson,
} from "./people";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("people graph", () => {
  it("finds the shortest intro chain from a direct acquaintance", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 500 });
    await seedDemoData(handle.db, user.id);
    const everyone = await listPeople(handle.db, user.id);
    const id = (name: string) => everyone.find((p) => p.name === name)?.id ?? "";
    expect(everyone[0]?.knownDirectly).toBe(true);

    // Камола ← Дилшод ← Азиз (direct): two hops.
    const toKamola = await findIntroPath(handle.db, user.id, id("Камола Насырова"));
    expect(toKamola?.map((s) => s.name)).toEqual([
      "Азиз Каримов",
      "Дилшод Рахимова",
      "Камола Насырова",
    ]);
    expect(toKamola?.[2]?.relation).toBe("работали вместе");

    // Edges are undirected: Нигора is reached from Малика.
    const toNigora = await findIntroPath(handle.db, user.id, id("Нигора Алиева"));
    expect(toNigora?.map((s) => s.name)).toEqual(["Малика Юсупова", "Нигора Алиева"]);

    // A direct acquaintance is a path of one.
    expect((await findIntroPath(handle.db, user.id, id("Азиз Каримов")))?.length).toBe(1);

    expect((await listItemsForPerson(handle.db, user.id, id("Азиз Каримов"))).length).toBe(2);
  });

  it("returns null when nobody connects, and never walks another user's graph", async () => {
    const owner = await upsertTelegramUser(handle.db, { telegramId: 501 });
    const stranger = await upsertTelegramUser(handle.db, { telegramId: 502 });
    await seedDemoData(handle.db, owner.id);
    const target = (await listPeople(handle.db, owner.id)).find((p) => !p.knownDirectly);
    expect(await findIntroPath(handle.db, stranger.id, target?.id ?? "")).toBeNull();
  });
});

describe("manual people edits", () => {
  it("toggles known, connects and merges only the user's own people", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 510 });
    const stranger = await upsertTelegramUser(handle.db, { telegramId: 511 });
    const [aziz, azizDup, bobur, other] = await handle.db
      .insert(people)
      .values([
        { userId: user.id, name: "Азиз Каримов" },
        { userId: user.id, name: "Азизбек", knownDirectly: false },
        { userId: user.id, name: "Бобур", knownDirectly: false },
        { userId: stranger.id, name: "Чужой" },
      ])
      .returning();
    if (!aziz || !azizDup || !bobur || !other) throw new Error("seed failed");
    const item = await createItem(handle.db, user.id, { type: "note" });
    await handle.db.insert(itemPeople).values({ itemId: item.id, personId: azizDup.id });

    expect(await setPersonKnown(handle.db, user.id, other.id, false)).toBe(false);
    expect(await connectOwnPeople(handle.db, user.id, aziz.id, other.id, null)).toBe(false);
    expect(await mergePeople(handle.db, user.id, aziz.id, other.id)).toBe(false);

    expect(await connectOwnPeople(handle.db, user.id, azizDup.id, bobur.id, "коллеги")).toBe(true);
    expect(await mergePeople(handle.db, user.id, aziz.id, azizDup.id)).toBe(true);

    const everyone = await listPeople(handle.db, user.id);
    expect(everyone.map((p) => p.name)).toEqual(["Азиз Каримов", "Бобур"]);
    expect(everyone[0]?.aliases).toEqual(["Азизбек"]);
    expect((await listItemsForPerson(handle.db, user.id, aziz.id)).map((i) => i.id)).toEqual([
      item.id,
    ]);
    expect((await listPeopleForItem(handle.db, user.id, item.id)).map((p) => p.name)).toEqual([
      "Азиз Каримов",
    ]);
    expect(await listPeopleForItem(handle.db, stranger.id, item.id)).toEqual([]);
    const path = await findIntroPath(handle.db, user.id, bobur.id);
    expect(path?.map((s) => [s.name, s.relation])).toEqual([
      ["Азиз Каримов", null],
      ["Бобур", "коллеги"],
    ]);

    expect(await setPersonKnown(handle.db, user.id, bobur.id, true)).toBe(true);
    expect((await findIntroPath(handle.db, user.id, bobur.id))?.length).toBe(1);
  });
});

describe("person cards by hand", () => {
  it("adds without duplicates, renames keeping an alias, lists connections and deletes", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 950 });
    const other = await upsertTelegramUser(handle.db, { telegramId: 951 });
    const base = { notes: null, howMet: null, knownDirectly: true };
    const { person: kamila, created } = await createPerson(handle.db, user.id, {
      ...base,
      name: "Камила",
    });
    expect(created).toBe(true);
    expect((await createPerson(handle.db, user.id, { ...base, name: "камила" })).created).toBe(
      false,
    );
    const { person: timur } = await createPerson(handle.db, user.id, { ...base, name: "Тимур" });
    await connectOwnPeople(handle.db, user.id, timur.id, kamila.id, "коллеги");

    expect(
      await updatePerson(handle.db, user.id, kamila.id, {
        name: "Камила Юсупова",
        notes: "дизайнер",
        howMet: null,
      }),
    ).toBe(true);
    expect(await getPerson(handle.db, user.id, kamila.id)).toMatchObject({
      name: "Камила Юсупова",
      aliases: ["Камила"],
      notes: "дизайнер",
    });
    expect(
      await updatePerson(handle.db, other.id, kamila.id, { name: "x", notes: null, howMet: null }),
    ).toBe(false);
    expect(await listConnections(handle.db, user.id, kamila.id)).toEqual([
      { id: timur.id, name: "Тимур", relation: "коллеги" },
    ]);

    expect(await deletePerson(handle.db, other.id, kamila.id)).toBe(false);
    expect(await deletePerson(handle.db, user.id, kamila.id)).toBe(true);
    expect(await listConnections(handle.db, user.id, timur.id)).toEqual([]);
  });
});
