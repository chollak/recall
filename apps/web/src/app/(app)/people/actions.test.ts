import { schema, upsertTelegramUser } from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { createLogger } from "@recall/observability";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state: { handle?: TestDb; userId?: string } = {};

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("@/server/session", () => ({ requireUser: async () => ({ id: state.userId }) }));
vi.mock("@/server/runtime", () => ({
  getDb: () => ({ db: state.handle?.db }),
  getLogger: () => createLogger({ service: "web-test", level: "silent" }),
}));

const { addPerson, connect, editPerson, merge, removePerson, toggleKnown } = await import(
  "./actions"
);

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

beforeAll(async () => {
  state.handle = await createTestDb();
  state.userId = (await upsertTelegramUser(state.handle.db, { telegramId: 900 })).id;
}, 30_000);

afterAll(async () => {
  await state.handle?.close();
});

describe("people actions", () => {
  it("validates input and edits the signed-in user's people", async () => {
    const db = state.handle?.db;
    const userId = state.userId;
    if (!db || !userId) throw new Error("no test db");
    const [aziz, dup, bobur] = await db
      .insert(schema.people)
      .values([
        { userId, name: "Азиз" },
        { userId, name: "Азизбек" },
        { userId, name: "Бобур" },
      ])
      .returning();
    if (!aziz || !dup || !bobur) throw new Error("seed failed");

    await expect(toggleKnown(form({ personId: "nope", known: "true" }))).rejects.toThrow();

    await toggleKnown(form({ personId: bobur.id, known: "false" }));
    await connect(form({ personId: aziz.id, otherId: bobur.id, relation: " коллеги " }));
    await merge(form({ personId: aziz.id, otherId: dup.id }));

    const rows = await db.select().from(schema.people).where(eq(schema.people.userId, userId));
    expect(rows.map((p) => [p.name, p.knownDirectly])).toEqual(
      expect.arrayContaining([
        ["Азиз", true],
        ["Бобур", false],
      ]),
    );
    expect(rows).toHaveLength(2);
    const [edge] = await db.select().from(schema.personEdges);
    expect(edge?.relation).toBe("коллеги");
  });

  it("adds, edits and deletes a person by hand", async () => {
    const db = state.handle?.db;
    const userId = state.userId;
    if (!db || !userId) throw new Error("no test db");
    await expect(addPerson(form({ name: "  ", notes: "", howMet: "" }))).rejects.toThrow();
    await expect(
      addPerson(form({ name: "Лола", notes: "", howMet: "конференция", known: "false" })),
    ).rejects.toThrow(/^redirect \/people\//);
    const [lola] = await db.select().from(schema.people).where(eq(schema.people.name, "Лола"));
    expect(lola).toMatchObject({ notes: null, howMet: "конференция", knownDirectly: false });
    if (!lola) return;
    await editPerson(form({ personId: lola.id, name: "Лола К.", notes: "продакт", howMet: "" }));
    const [edited] = await db.select().from(schema.people).where(eq(schema.people.id, lola.id));
    expect(edited).toMatchObject({ name: "Лола К.", notes: "продакт", howMet: null });
    await expect(removePerson(form({ personId: lola.id }))).rejects.toThrow("redirect /people");
    expect(await db.select().from(schema.people).where(eq(schema.people.id, lola.id))).toEqual([]);
  });
});
