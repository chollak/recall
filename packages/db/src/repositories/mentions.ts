import { and, eq, or, sql } from "drizzle-orm";
import type { Database } from "../client";
import { itemPeople, people, personEdges, reminders } from "../schema";

export interface Mention {
  name: string;
  context: string;
  /** The user knows them personally; never downgrades a person already marked so. */
  known: boolean;
}

export interface Relation {
  a: string;
  b: string;
  relation: string;
}

/**
 * Links people the AI found in an item, matching existing people by full name, first name
 * or alias (case-insensitive) and creating the rest, then records who knows whom among them.
 * Returns the linked person ids.
 */
export async function linkPeopleToItem(
  db: Database,
  userId: string,
  itemId: string,
  mentioned: Mention[],
  relations: Relation[] = [],
): Promise<string[]> {
  const ids: string[] = [];
  const byName = new Map<string, string>();
  for (const { name, context, known } of mentioned) {
    const lower = name.toLowerCase();
    const [existing] = await db
      .select({ id: people.id, knownDirectly: people.knownDirectly })
      .from(people)
      .where(
        and(
          eq(people.userId, userId),
          sql`(lower(${people.name}) = ${lower}
            or lower(split_part(${people.name}, ' ', 1)) = ${lower}
            or exists (select 1 from unnest(${people.aliases}) a where lower(a) = ${lower}))`,
        ),
      )
      .limit(1);
    if (existing && known && !existing.knownDirectly) {
      await db.update(people).set({ knownDirectly: true }).where(eq(people.id, existing.id));
    }
    const id =
      existing?.id ??
      (
        await db
          .insert(people)
          .values({ userId, name, notes: context || null, knownDirectly: known })
          .returning({ id: people.id })
      )[0]?.id;
    if (!id) continue;
    byName.set(lower, id);
    byName.set(lower.split(" ")[0] ?? lower, id);
    if (ids.includes(id)) continue;
    ids.push(id);
    await db.insert(itemPeople).values({ itemId, personId: id }).onConflictDoNothing();
  }
  for (const { a, b, relation } of relations) {
    const from = byName.get(a.toLowerCase());
    const to = byName.get(b.toLowerCase());
    if (from && to && from !== to) await linkPeople(db, from, to, relation || null);
  }
  return ids;
}

/** One undirected edge per pair: an existing edge in either direction is kept as is. */
async function linkPeople(
  db: Database,
  from: string,
  to: string,
  relation: string | null,
): Promise<void> {
  const [edge] = await db
    .select({ from: personEdges.fromPersonId })
    .from(personEdges)
    .where(
      or(
        and(eq(personEdges.fromPersonId, from), eq(personEdges.toPersonId, to)),
        and(eq(personEdges.fromPersonId, to), eq(personEdges.toPersonId, from)),
      ),
    )
    .limit(1);
  if (!edge) await db.insert(personEdges).values({ fromPersonId: from, toPersonId: to, relation });
}

/** One pending reminder per item: re-processing an item moves it instead of duplicating it. */
export async function scheduleReminder(
  db: Database,
  userId: string,
  itemId: string,
  remindAt: Date,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .delete(reminders)
      .where(and(eq(reminders.itemId, itemId), eq(reminders.status, "pending")));
    await tx.insert(reminders).values({ userId, itemId, remindAt });
  });
}
