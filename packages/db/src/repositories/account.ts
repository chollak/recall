import { asc, eq, inArray, or } from "drizzle-orm";
import type { Database } from "../client";
import {
  digests,
  items,
  itemTags,
  people,
  personEdges,
  reminders,
  tags,
  thoughts,
  topics,
} from "../schema";

export const EXPORT_VERSION = 1;

/** Everything the user saved, as plain JSON; embeddings and internal fields are left out. */
export async function exportUserData(db: Database, userId: string) {
  const [itemRows, tagRows, peopleRows, reminderRows, thoughtRows] = await Promise.all([
    db.select().from(items).where(eq(items.userId, userId)).orderBy(asc(items.createdAt)),
    db
      .select({ itemId: itemTags.itemId, name: tags.name })
      .from(itemTags)
      .innerJoin(tags, eq(tags.id, itemTags.tagId))
      .where(eq(tags.userId, userId)),
    db.select().from(people).where(eq(people.userId, userId)).orderBy(asc(people.name)),
    db
      .select()
      .from(reminders)
      .where(eq(reminders.userId, userId))
      .orderBy(asc(reminders.remindAt)),
    db.select().from(thoughts).where(eq(thoughts.userId, userId)).orderBy(asc(thoughts.createdAt)),
  ]);
  const tagsByItem = new Map<string, string[]>();
  for (const t of tagRows) tagsByItem.set(t.itemId, [...(tagsByItem.get(t.itemId) ?? []), t.name]);
  const personIds = peopleRows.map((p) => p.id);
  const edges = personIds.length
    ? await db
        .select()
        .from(personEdges)
        .where(
          or(
            inArray(personEdges.fromPersonId, personIds),
            inArray(personEdges.toPersonId, personIds),
          ),
        )
    : [];
  const names = new Map(peopleRows.map((p) => [p.id, p.name]));
  return {
    version: EXPORT_VERSION,
    items: itemRows.map((i) => ({
      id: i.id,
      createdAt: i.createdAt,
      type: i.type,
      kind: i.kind,
      folder: i.para,
      status: i.status,
      title: i.title,
      summary: i.summary,
      sourceUrl: i.sourceUrl,
      text: i.cleanText,
      originalText: i.rawText,
      tags: (tagsByItem.get(i.id) ?? []).sort(),
    })),
    people: peopleRows.map((p) => ({
      id: p.id,
      name: p.name,
      aliases: p.aliases,
      notes: p.notes,
      howMet: p.howMet,
      knownDirectly: p.knownDirectly,
      tags: p.tags,
    })),
    connections: edges.map((e) => ({
      a: names.get(e.fromPersonId) ?? e.fromPersonId,
      b: names.get(e.toPersonId) ?? e.toPersonId,
      relation: e.relation,
    })),
    thoughts: thoughtRows.map((t) => ({
      itemId: t.itemId,
      createdAt: t.createdAt,
      status: t.status,
      title: t.title,
      body: t.body,
      quote: t.quote,
      myTake: t.userTake,
    })),
    reminders: reminderRows.map((r) => ({
      itemId: r.itemId,
      remindAt: r.remindAt,
      status: r.status,
    })),
  };
}

export type UserExport = Awaited<ReturnType<typeof exportUserData>>;

/**
 * Deletes every record, topic page, person, tag, reminder and digest of the user. The account, its sign-in
 * sessions and the AI cost log stay, so the user can keep using the bot.
 */
export async function wipeUserData(
  db: Database,
  userId: string,
): Promise<{ items: number; people: number }> {
  return db.transaction(async (tx) => {
    const deletedItems = await tx
      .delete(items)
      .where(eq(items.userId, userId))
      .returning({ id: items.id });
    const deletedPeople = await tx
      .delete(people)
      .where(eq(people.userId, userId))
      .returning({ id: people.id });
    await tx.delete(tags).where(eq(tags.userId, userId));
    await tx.delete(reminders).where(eq(reminders.userId, userId));
    await tx.delete(digests).where(eq(digests.userId, userId));
    await tx.delete(topics).where(eq(topics.userId, userId));
    return { items: deletedItems.length, people: deletedPeople.length };
  });
}
