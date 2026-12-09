import { and, arrayContains, eq } from "drizzle-orm";
import type { Database } from "../client";
import { people, personEdges } from "../schema";
import { DEMO_TAG } from "./data";

/** Marks the demo family so it can be removed without touching other demo rows. */
export const DEMO_FAMILY_TAG = "демо-семья";

/** Name and who they are to the user; no relation means they are placed through `DEMO_FAMILY_TIES`. */
const FAMILY: [string, string | null][] = [
  ["Зульфия (демо)", "бабушка"],
  ["Рашид (демо)", "дедушка"],
  ["Гульнора (демо)", "мама"],
  ["Бахтиёр (демо)", "папа"],
  ["Фаррух (демо)", "дядя"],
  ["Нилуфар (демо)", "тётя"],
  ["Мадина (демо)", "жена"],
  ["Алишер (демо)", "брат"],
  ["Дильноза (демо)", "сестра"],
  ["Санжар (демо)", null],
  ["Тимур (демо)", "сын"],
  ["Амина (демо)", "дочь"],
  ["Бобур (демо)", null],
  ["Сабина (демо)", null],
];

/** [X, Y, L]: Y is X's L. */
const DEMO_FAMILY_TIES: [string, string, string][] = [
  ["Рашид (демо)", "Зульфия (демо)", "жена"],
  ["Зульфия (демо)", "Бахтиёр (демо)", "сын"],
  ["Бахтиёр (демо)", "Фаррух (демо)", "брат"],
  ["Бахтиёр (демо)", "Гульнора (демо)", "жена"],
  ["Фаррух (демо)", "Нилуфар (демо)", "жена"],
  ["Фаррух (демо)", "Санжар (демо)", "сын"],
  ["Алишер (демо)", "Бобур (демо)", "сын"],
  ["Дильноза (демо)", "Сабина (демо)", "дочь"],
  ["Мадина (демо)", "Тимур (демо)", "сын"],
];

export async function removeDemoFamily(db: Database, userId: string): Promise<void> {
  await db
    .delete(people)
    .where(and(eq(people.userId, userId), arrayContains(people.tags, [DEMO_FAMILY_TAG])));
}

/** A made-up three-generation family to preview the tree. Re-runnable; removed by tag. */
export async function seedDemoFamily(db: Database, userId: string): Promise<number> {
  await removeDemoFamily(db, userId);
  const rows = await db
    .insert(people)
    .values(
      FAMILY.map(([name, relationToMe]) => ({
        userId,
        name,
        relationToMe,
        notes: "Тестовая карточка для семейного дерева.",
        tags: ["Семья", DEMO_TAG, DEMO_FAMILY_TAG],
      })),
    )
    .returning({ id: people.id, name: people.name });
  const ids = new Map(rows.map((r) => [r.name, r.id]));
  const edges = DEMO_FAMILY_TIES.flatMap(([from, to, relation]) => {
    const a = ids.get(from);
    const b = ids.get(to);
    return a && b ? [{ fromPersonId: a, toPersonId: b, relation, strength: 3 }] : [];
  });
  if (edges.length) await db.insert(personEdges).values(edges);
  return rows.length;
}
