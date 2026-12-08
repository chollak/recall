import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Database } from "../client";
import { itemPeople, items, people } from "../schema";

export type Person = typeof people.$inferSelect;

export async function listPeople(db: Database, userId: string): Promise<Person[]> {
  return db
    .select()
    .from(people)
    .where(eq(people.userId, userId))
    .orderBy(desc(people.knownDirectly), asc(people.name));
}

export interface PathStep {
  personId: string;
  name: string;
  /** Relation to the previous person in the path; null for the first step. */
  relation: string | null;
}

/** Hard cap: beyond 3 hands an introduction is not a realistic plan. */
export const MAX_HOPS = 3;

/**
 * Shortest chain of acquaintances from someone the user knows directly to `targetId`,
 * at most MAX_HOPS edges. Edges are undirected. Among equally short chains the one with
 * the strongest ties wins. Returns null when there is no chain.
 */
export async function findIntroPath(
  db: Database,
  userId: string,
  targetId: string,
): Promise<PathStep[] | null> {
  const rows = await db.execute<{ path: string[]; relations: (string | null)[] }>(sql`
    with recursive
      edges as (
        select e.from_person_id as a, e.to_person_id as b, e.relation, e.strength
        from person_edges e join people p on p.id = e.from_person_id
        where p.user_id = ${userId}
        union all
        select e.to_person_id, e.from_person_id, e.relation, e.strength
        from person_edges e join people p on p.id = e.from_person_id
        where p.user_id = ${userId}
      ),
      walk(person, path, relations, hops, weight) as (
        select id, array[id], array[null::text], 0, 0
        from people where user_id = ${userId} and known_directly
        union all
        select e.b, w.path || e.b, w.relations || e.relation, w.hops + 1, w.weight + e.strength
        from walk w join edges e on e.a = w.person
        where w.hops < ${MAX_HOPS} and not e.b = any(w.path) and w.person <> ${targetId}
      )
    select path, relations from walk
    where person = ${targetId}
    order by hops asc, weight desc
    limit 1
  `);
  // postgres-js returns an array of rows, PGlite an object with `rows`.
  const list = Array.isArray(rows) ? rows : (rows as { rows: unknown[] }).rows;
  const row = list[0] as { path: string[]; relations: (string | null)[] } | undefined;
  if (!row) return null;
  const { path, relations } = row;
  const names = new Map(
    (
      await db
        .select({ id: people.id, name: people.name })
        .from(people)
        .where(eq(people.userId, userId))
    ).map((p) => [p.id, p.name]),
  );
  return path.map((personId, i) => ({
    personId,
    name: names.get(personId) ?? "?",
    relation: relations[i] ?? null,
  }));
}

/** Items that mention a person, newest first. */
export async function listItemsForPerson(
  db: Database,
  userId: string,
  personId: string,
  limit = 5,
): Promise<{ id: string; title: string | null; sourceUrl: string | null }[]> {
  return db
    .select({ id: items.id, title: items.title, sourceUrl: items.sourceUrl })
    .from(itemPeople)
    .innerJoin(items, eq(items.id, itemPeople.itemId))
    .where(and(eq(items.userId, userId), eq(itemPeople.personId, personId)))
    .orderBy(desc(items.createdAt))
    .limit(limit);
}
