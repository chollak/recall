import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedDemoData } from "../seed/seed";
import { createTestDb, type TestDb } from "../testing/test-db";
import { findIntroPath, listItemsForPerson, listPeople } from "./people";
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
