import { and, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { Database } from "../client";
import { contactAccounts, people, personEdges, users } from "../schema";

export type ContactAccount = typeof contactAccounts.$inferSelect;

/** A contact as the sync hands it over; see `toSyncContacts` in @recall/core. */
export interface ContactInput {
  externalId: string;
  name: string;
  org: string | null;
  note: string | null;
  birthday: string | null;
  groups: string[];
  related: { name: string; label: string }[];
}

export interface SyncResult {
  created: number;
  updated: number;
  removed: number;
  links: number;
  selfPersonId: string | null;
}

/** Contacts are synced at most this often unless the person asks for it. */
export const CONTACT_SYNC_EVERY_MS = 24 * 3_600_000;

export async function getContactAccount(
  db: Database,
  userId: string,
): Promise<ContactAccount | undefined> {
  const [row] = await db.select().from(contactAccounts).where(eq(contactAccounts.userId, userId));
  return row;
}

/** Connects (or reconnects) the address book and asks for a sync right away. */
export async function saveContactAccount(
  db: Database,
  userId: string,
  input: { username: string; secret: string },
): Promise<void> {
  const now = new Date();
  await db
    .insert(contactAccounts)
    .values({ userId, ...input, syncRequestedAt: now })
    .onConflictDoUpdate({
      target: contactAccounts.userId,
      set: { ...input, syncRequestedAt: now, lastError: null, updatedAt: now },
    });
}

/** Disconnects the address book. Synced people stay, as ordinary cards. */
export async function deleteContactAccount(db: Database, userId: string): Promise<void> {
  await db.delete(contactAccounts).where(eq(contactAccounts.userId, userId));
  await db
    .update(people)
    .set({ source: "manual", externalId: null })
    .where(and(eq(people.userId, userId), eq(people.source, "icloud")));
}

export async function requestContactSync(db: Database, userId: string): Promise<void> {
  await db
    .update(contactAccounts)
    .set({ syncRequestedAt: new Date() })
    .where(eq(contactAccounts.userId, userId));
}

/** Accounts never synced, synced over a day ago, or with a sync requested since the last one. */
export async function listDueContactAccounts(
  db: Database,
  now = new Date(),
): Promise<ContactAccount[]> {
  return db
    .select()
    .from(contactAccounts)
    .where(
      or(
        isNull(contactAccounts.lastSyncAt),
        lt(contactAccounts.lastSyncAt, new Date(now.getTime() - CONTACT_SYNC_EVERY_MS)),
        gt(contactAccounts.syncRequestedAt, contactAccounts.lastSyncAt),
      ),
    );
}

/** Records the outcome; a failure also counts as a sync, so a bad password is not retried every minute. */
export async function finishContactSync(
  db: Database,
  accountId: string,
  result: { error: string | null; contactCount?: number | undefined },
): Promise<void> {
  await db
    .update(contactAccounts)
    .set({
      lastSyncAt: new Date(),
      lastError: result.error,
      ...(result.contactCount === undefined ? {} : { contactCount: result.contactCount }),
    })
    .where(eq(contactAccounts.id, accountId));
}

/** Marks which card is the user; relations on that card become "who they are to me". */
export async function setSelfPerson(
  db: Database,
  userId: string,
  personId: string | null,
): Promise<void> {
  await db.update(users).set({ selfPersonId: personId }).where(eq(users.id, userId));
}

const lower = (s: string) => s.trim().toLowerCase();

/**
 * Mirrors the address book into people: creates and updates synced cards, adopts a
 * same-named hand-made card instead of duplicating it, removes cards deleted from the
 * address book, and turns related names into relations. Runs in one transaction.
 */
export async function syncContactPeople(
  db: Database,
  userId: string,
  contacts: ContactInput[],
): Promise<SyncResult> {
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId));
    if (!user) throw new Error("user not found");
    const all = await tx.select().from(people).where(eq(people.userId, userId));
    const byExternal = new Map(all.filter((p) => p.externalId).map((p) => [p.externalId, p]));
    const manualByName = new Map(
      all.filter((p) => !p.externalId).map((p) => [lower(p.name), p] as const),
    );
    const result: SyncResult = { created: 0, updated: 0, removed: 0, links: 0, selfPersonId: null };
    const idOf = new Map<string, string>();

    for (const c of contacts) {
      const fields = { name: c.name, org: c.org, birthday: c.birthday, tags: c.groups };
      const current = byExternal.get(c.externalId) ?? manualByName.get(lower(c.name));
      if (current) {
        const renamed = lower(current.name) !== lower(c.name);
        const aliases = renamed
          ? [...new Set([...current.aliases, current.name])]
          : current.aliases;
        await tx
          .update(people)
          .set({
            ...fields,
            aliases,
            notes: current.notes ?? c.note,
            source: "icloud",
            externalId: c.externalId,
            updatedAt: new Date(),
          })
          .where(eq(people.id, current.id));
        manualByName.delete(lower(current.name));
        idOf.set(c.externalId, current.id);
        result.updated += 1;
      } else {
        const [row] = await tx
          .insert(people)
          .values({
            userId,
            ...fields,
            notes: c.note,
            knownDirectly: true,
            source: "icloud",
            externalId: c.externalId,
          })
          .returning({ id: people.id });
        if (row) idOf.set(c.externalId, row.id);
        result.created += 1;
      }
    }

    // Cards deleted from the address book. An empty download is never taken as "delete all".
    if (contacts.length > 0) {
      const keep = new Set(contacts.map((c) => c.externalId));
      const gone = all.filter(
        (p) => p.source === "icloud" && p.externalId && !keep.has(p.externalId),
      );
      if (gone.length > 0) {
        await tx.delete(people).where(
          and(
            eq(people.userId, userId),
            inArray(
              people.id,
              gone.map((p) => p.id),
            ),
          ),
        );
        result.removed = gone.length;
      }
    }

    // Who is the user: the chosen card, else a contact with the user's own name.
    const selfId =
      (user.selfPersonId && [...idOf.values()].includes(user.selfPersonId)
        ? user.selfPersonId
        : null) ??
      (user.displayName
        ? (idOf.get(
            contacts.find((c) => lower(c.name) === lower(user.displayName ?? ""))?.externalId ?? "",
          ) ?? null)
        : null);
    if (selfId && selfId !== user.selfPersonId)
      await tx.update(users).set({ selfPersonId: selfId }).where(eq(users.id, userId));
    result.selfPersonId = selfId;

    // Related names point at other contacts by full name, or by a first name only one has.
    const nameIndex = new Map<string, string | null>();
    for (const c of contacts) {
      const id = idOf.get(c.externalId);
      if (!id) continue;
      nameIndex.set(lower(c.name), id);
      const first = lower(c.name).split(/\s+/)[0] ?? "";
      if (first && first !== lower(c.name)) nameIndex.set(first, nameIndex.has(first) ? null : id);
    }
    if (selfId) {
      await tx
        .update(people)
        .set({ relationToMe: null })
        .where(and(eq(people.userId, userId), eq(people.source, "icloud")));
    }
    for (const c of contacts) {
      const fromId = idOf.get(c.externalId);
      if (!fromId) continue;
      for (const r of c.related) {
        const toId = nameIndex.get(lower(r.name));
        if (!toId || toId === fromId) continue;
        if (fromId === selfId) {
          await tx
            .update(people)
            .set({ relationToMe: r.label || null })
            .where(eq(people.id, toId));
          result.links += 1;
          continue;
        }
        const [edge] = await tx
          .select()
          .from(personEdges)
          .where(
            or(
              and(eq(personEdges.fromPersonId, fromId), eq(personEdges.toPersonId, toId)),
              and(eq(personEdges.fromPersonId, toId), eq(personEdges.toPersonId, fromId)),
            ),
          );
        if (!edge) {
          await tx.insert(personEdges).values({
            fromPersonId: fromId,
            toPersonId: toId,
            relation: r.label || null,
            strength: 3,
          });
          result.links += 1;
        } else if (edge.fromPersonId === fromId && edge.relation !== (r.label || null)) {
          await tx
            .update(personEdges)
            .set({ relation: r.label || null })
            .where(and(eq(personEdges.fromPersonId, fromId), eq(personEdges.toPersonId, toId)));
        }
      }
    }
    return result;
  });
}

/** Everyone with their ties, for the graph and the family tree. */
export async function loadPeopleGraph(db: Database, userId: string) {
  const [user] = await db
    .select({ selfPersonId: users.selfPersonId })
    .from(users)
    .where(eq(users.id, userId));
  const nodes = await db
    .select({
      id: people.id,
      name: people.name,
      relationToMe: people.relationToMe,
      tags: people.tags,
      knownDirectly: people.knownDirectly,
      birthday: people.birthday,
      org: people.org,
    })
    .from(people)
    .where(eq(people.userId, userId));
  const edges = await db
    .select({
      from: personEdges.fromPersonId,
      to: personEdges.toPersonId,
      relation: personEdges.relation,
    })
    .from(personEdges)
    .innerJoin(people, eq(people.id, personEdges.fromPersonId))
    .where(eq(people.userId, userId));
  return { selfPersonId: user?.selfPersonId ?? null, nodes, edges };
}

export type PeopleGraph = Awaited<ReturnType<typeof loadPeopleGraph>>;

/** People with a birthday, for reminders. */
export async function listBirthdays(
  db: Database,
  userId: string,
): Promise<{ id: string; name: string; birthday: string; relationToMe: string | null }[]> {
  const rows = await db
    .select({
      id: people.id,
      name: people.name,
      birthday: people.birthday,
      relationToMe: people.relationToMe,
    })
    .from(people)
    .where(and(eq(people.userId, userId), sql`${people.birthday} is not null`));
  return rows.flatMap((r) => (r.birthday ? [{ ...r, birthday: r.birthday }] : []));
}
