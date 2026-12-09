import { and, asc, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import type { Database } from "../client";
import { itemPeople, items, people, personEdges } from "../schema";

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

/** People mentioned in one item, by name. */
export async function listPeopleForItem(
  db: Database,
  userId: string,
  itemId: string,
): Promise<Pick<Person, "id" | "name" | "notes">[]> {
  return db
    .select({ id: people.id, name: people.name, notes: people.notes })
    .from(itemPeople)
    .innerJoin(people, eq(people.id, itemPeople.personId))
    .where(and(eq(people.userId, userId), eq(itemPeople.itemId, itemId)))
    .orderBy(asc(people.name));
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

/**
 * One undirected edge per pair: an existing edge in either direction is kept, and only gets
 * a relation when it had none. Callers check that both people belong to the same user.
 */
export async function connectPeople(
  db: Database,
  from: string,
  to: string,
  relation: string | null,
): Promise<void> {
  const [edge] = await db
    .select()
    .from(personEdges)
    .where(
      or(
        and(eq(personEdges.fromPersonId, from), eq(personEdges.toPersonId, to)),
        and(eq(personEdges.fromPersonId, to), eq(personEdges.toPersonId, from)),
      ),
    )
    .limit(1);
  if (!edge) {
    await db.insert(personEdges).values({ fromPersonId: from, toPersonId: to, relation });
  } else if (!edge.relation && relation) {
    await db
      .update(personEdges)
      .set({ relation })
      .where(
        and(
          eq(personEdges.fromPersonId, edge.fromPersonId),
          eq(personEdges.toPersonId, edge.toPersonId),
        ),
      );
  }
}

async function ownedIds(db: Database, userId: string, ids: string[]): Promise<Set<string>> {
  const rows = await db
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.userId, userId), inArray(people.id, ids)));
  return new Set(rows.map((r) => r.id));
}

/** Manual edit from the people page. Returns false when the person is not the user's. */
export async function setPersonKnown(
  db: Database,
  userId: string,
  personId: string,
  known: boolean,
): Promise<boolean> {
  const rows = await db
    .update(people)
    .set({ knownDirectly: known, updatedAt: new Date() })
    .where(and(eq(people.userId, userId), eq(people.id, personId)))
    .returning({ id: people.id });
  return rows.length > 0;
}

/** Manual "A knows B" from the people page. Returns false unless both are the user's. */
export async function connectOwnPeople(
  db: Database,
  userId: string,
  a: string,
  b: string,
  relation: string | null,
): Promise<boolean> {
  if (a === b || (await ownedIds(db, userId, [a, b])).size !== 2) return false;
  await connectPeople(db, a, b, relation);
  return true;
}

/**
 * Folds a duplicate into the person kept: mentions and acquaintances move over, the
 * duplicate's name becomes an alias so the AI matches it next time, then it is deleted.
 */
export async function mergePeople(
  db: Database,
  userId: string,
  keepId: string,
  dropId: string,
): Promise<boolean> {
  if (keepId === dropId || (await ownedIds(db, userId, [keepId, dropId])).size !== 2) {
    return false;
  }
  await db.transaction(async (tx) => {
    const [keep] = await tx.select().from(people).where(eq(people.id, keepId));
    const [drop] = await tx.select().from(people).where(eq(people.id, dropId));
    if (!keep || !drop) return;
    const mentions = await tx
      .select({ itemId: itemPeople.itemId })
      .from(itemPeople)
      .where(eq(itemPeople.personId, dropId));
    if (mentions.length) {
      await tx
        .insert(itemPeople)
        .values(mentions.map((m) => ({ itemId: m.itemId, personId: keepId })))
        .onConflictDoNothing();
    }
    const edges = await tx
      .select()
      .from(personEdges)
      .where(or(eq(personEdges.fromPersonId, dropId), eq(personEdges.toPersonId, dropId)));
    for (const e of edges) {
      const other = e.fromPersonId === dropId ? e.toPersonId : e.fromPersonId;
      if (other !== keepId) await connectPeople(tx, keepId, other, e.relation);
    }
    const aliases = [...new Set([...keep.aliases, drop.name, ...drop.aliases])].filter(
      (a) => a.toLowerCase() !== keep.name.toLowerCase(),
    );
    await tx
      .update(people)
      .set({
        aliases,
        knownDirectly: keep.knownDirectly || drop.knownDirectly,
        notes: keep.notes ?? drop.notes,
        howMet: keep.howMet ?? drop.howMet,
        updatedAt: new Date(),
      })
      .where(eq(people.id, keepId));
    await tx.delete(people).where(and(eq(people.id, dropId), ne(people.id, keepId)));
  });
  return true;
}

export async function getPerson(
  db: Database,
  userId: string,
  personId: string,
): Promise<Person | undefined> {
  const [person] = await db
    .select()
    .from(people)
    .where(and(eq(people.userId, userId), eq(people.id, personId)))
    .limit(1);
  return person;
}

export interface PersonFields {
  name: string;
  notes: string | null;
  howMet: string | null;
}

/**
 * Adds a person by hand. A person with the same name or alias (any case) is returned instead
 * of a duplicate, so the AI and the user share one card.
 */
export async function createPerson(
  db: Database,
  userId: string,
  fields: PersonFields & { knownDirectly: boolean },
): Promise<{ person: Person; created: boolean }> {
  const lower = fields.name.toLowerCase();
  const [existing] = await db
    .select()
    .from(people)
    .where(
      and(
        eq(people.userId, userId),
        sql`(lower(${people.name}) = ${lower}
          or exists (select 1 from unnest(${people.aliases}) a where lower(a) = ${lower}))`,
      ),
    )
    .limit(1);
  if (existing) return { person: existing, created: false };
  const [person] = await db
    .insert(people)
    .values({ userId, ...fields })
    .returning();
  if (!person) throw new Error("person insert returned nothing");
  return { person, created: true };
}

/** Edits name and notes; the old name stays as an alias so the AI still recognises it. */
export async function updatePerson(
  db: Database,
  userId: string,
  personId: string,
  fields: PersonFields,
): Promise<boolean> {
  const current = await getPerson(db, userId, personId);
  if (!current) return false;
  const renamed = current.name.toLowerCase() !== fields.name.toLowerCase();
  const aliases = renamed
    ? [...new Set([...current.aliases, current.name])].filter(
        (a) => a.toLowerCase() !== fields.name.toLowerCase(),
      )
    : current.aliases;
  await db
    .update(people)
    .set({ ...fields, aliases, updatedAt: new Date() })
    .where(and(eq(people.userId, userId), eq(people.id, personId)));
  return true;
}

/** Deletes a person with their mentions and acquaintances; records stay. */
export async function deletePerson(
  db: Database,
  userId: string,
  personId: string,
): Promise<boolean> {
  const rows = await db
    .delete(people)
    .where(and(eq(people.userId, userId), eq(people.id, personId)))
    .returning({ id: people.id });
  return rows.length > 0;
}

/** Everyone the person is connected to, in either direction, by name. */
export async function listConnections(
  db: Database,
  userId: string,
  personId: string,
): Promise<{ id: string; name: string; relation: string | null }[]> {
  const edges = await db
    .select()
    .from(personEdges)
    .where(or(eq(personEdges.fromPersonId, personId), eq(personEdges.toPersonId, personId)));
  const others = new Map(
    edges.map((e) => [e.fromPersonId === personId ? e.toPersonId : e.fromPersonId, e.relation]),
  );
  if (others.size === 0) return [];
  const rows = await db
    .select({ id: people.id, name: people.name })
    .from(people)
    .where(and(eq(people.userId, userId), inArray(people.id, [...others.keys()])))
    .orderBy(asc(people.name));
  return rows.map((r) => ({ ...r, relation: others.get(r.id) ?? null }));
}
