import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../testing/test-db";
import {
  deleteContactAccount,
  finishContactSync,
  getContactAccount,
  listBirthdays,
  listDueContactAccounts,
  loadPeopleGraph,
  requestContactSync,
  saveContactAccount,
  syncContactPeople,
} from "./contacts";
import { createPerson, listPeople } from "./people";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

const contact = (
  externalId: string,
  name: string,
  related: { name: string; label: string }[] = [],
  extra: Partial<{ birthday: string; groups: string[] }> = {},
) => ({
  externalId,
  name,
  org: null,
  note: null,
  birthday: extra.birthday ?? null,
  groups: extra.groups ?? [],
  related,
});

describe("contacts", () => {
  it("keeps one account, due when new or requested", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 7001 });
    await saveContactAccount(handle.db, user.id, { username: "a@icloud.com", secret: "s1" });
    await saveContactAccount(handle.db, user.id, { username: "a@icloud.com", secret: "s2" });
    const account = await getContactAccount(handle.db, user.id);
    expect(account?.secret).toBe("s2");
    expect((await listDueContactAccounts(handle.db)).map((a) => a.userId)).toContain(user.id);

    await finishContactSync(handle.db, account?.id as string, { error: null, contactCount: 3 });
    expect((await listDueContactAccounts(handle.db)).map((a) => a.userId)).not.toContain(user.id);
    await requestContactSync(handle.db, user.id);
    expect((await listDueContactAccounts(handle.db)).map((a) => a.userId)).toContain(user.id);
  });

  it("mirrors contacts into people with relations to me and between them", async () => {
    const user = await upsertTelegramUser(handle.db, {
      telegramId: 7002,
      displayName: "Шукур Сапаев",
    });
    // A card made by AI earlier is adopted, not duplicated.
    await createPerson(handle.db, user.id, {
      name: "Бобур Каримов",
      notes: "из заметки",
      howMet: null,
      knownDirectly: true,
    });

    const first = await syncContactPeople(handle.db, user.id, [
      contact("me", "Шукур Сапаев", [
        { name: "Азиз Каримов", label: "Brother" },
        { name: "Лола", label: "дочь" },
      ]),
      contact("a", "Азиз Каримов", [{ name: "Бобур", label: "сын" }], {
        birthday: "--03-15",
        groups: ["Семья"],
      }),
      contact("b", "Бобур Каримов"),
      contact("l", "Лола"),
    ]);
    expect(first).toMatchObject({ created: 3, updated: 1, removed: 0, links: 3 });
    expect(first.selfPersonId).not.toBeNull();

    const everyone = await listPeople(handle.db, user.id);
    expect(everyone).toHaveLength(4);
    const byName = new Map(everyone.map((p) => [p.name, p]));
    expect(byName.get("Азиз Каримов")).toMatchObject({
      relationToMe: "Brother",
      tags: ["Семья"],
      birthday: "--03-15",
      source: "icloud",
    });
    expect(byName.get("Бобур Каримов")).toMatchObject({ notes: "из заметки", externalId: "b" });

    const graph = await loadPeopleGraph(handle.db, user.id);
    expect(graph.selfPersonId).toBe(first.selfPersonId);
    expect(graph.edges).toEqual([
      {
        from: byName.get("Азиз Каримов")?.id,
        to: byName.get("Бобур Каримов")?.id,
        relation: "сын",
      },
    ]);
    expect((await listBirthdays(handle.db, user.id)).map((b) => b.name)).toEqual(["Азиз Каримов"]);

    // Lola is deleted from the phone; an empty download deletes nothing.
    const second = await syncContactPeople(handle.db, user.id, [
      contact("me", "Шукур Сапаев"),
      contact("a", "Азиз К."),
      contact("b", "Бобур Каримов"),
    ]);
    expect(second.removed).toBe(1);
    const renamed = (await listPeople(handle.db, user.id)).find((p) => p.externalId === "a");
    expect(renamed).toMatchObject({
      name: "Азиз К.",
      aliases: ["Азиз Каримов"],
      relationToMe: null,
    });
    expect((await syncContactPeople(handle.db, user.id, [])).removed).toBe(0);

    await deleteContactAccount(handle.db, user.id);
    expect((await listPeople(handle.db, user.id)).every((p) => p.source === "manual")).toBe(true);
  });
});
