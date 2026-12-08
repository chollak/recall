import { and, arrayContains, eq, inArray } from "drizzle-orm";
import type { Database } from "../client";
import { completeItem } from "../repositories/processing";
import { itemPeople, items, itemTags, people, personEdges, reminders, tags } from "../schema";
import { DEMO_EDGES, DEMO_ITEMS, DEMO_PEOPLE, DEMO_TAG } from "./data";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Removes only demo rows: items tagged DEMO_TAG and people carrying it. Real data is untouched. */
export async function removeDemoData(db: Database, userId: string): Promise<void> {
  const demoItemIds = db
    .select({ id: itemTags.itemId })
    .from(itemTags)
    .innerJoin(tags, eq(tags.id, itemTags.tagId))
    .where(and(eq(tags.userId, userId), eq(tags.name, DEMO_TAG)));
  await db.delete(items).where(and(eq(items.userId, userId), inArray(items.id, demoItemIds)));
  await db
    .delete(people)
    .where(and(eq(people.userId, userId), arrayContains(people.tags, [DEMO_TAG])));
}

/** Fills the user's base with demo items, people, links between them and reminders. Re-runnable. */
export async function seedDemoData(
  db: Database,
  userId: string,
  now = new Date(),
): Promise<{ items: number; people: number; reminders: number }> {
  await removeDemoData(db, userId);

  const personIds = new Map<string, string>();
  for (const person of DEMO_PEOPLE) {
    const [row] = await db
      .insert(people)
      .values({
        userId,
        name: person.name,
        aliases: person.aliases ?? [],
        howMet: person.howMet ?? null,
        knownDirectly: person.knownDirectly ?? true,
        notes: person.notes,
        tags: [...person.tags, DEMO_TAG],
      })
      .returning({ id: people.id });
    if (row) personIds.set(person.name, row.id);
  }
  const edges = DEMO_EDGES.flatMap(([a, b, relation, strength]) => {
    const from = personIds.get(a);
    const to = personIds.get(b);
    return from && to ? [{ fromPersonId: from, toPersonId: to, relation, strength }] : [];
  });
  if (edges.length) await db.insert(personEdges).values(edges);

  let reminderCount = 0;
  for (const demo of DEMO_ITEMS) {
    const createdAt = new Date(now.getTime() - demo.daysAgo * DAY_MS);
    const [item] = await db
      .insert(items)
      .values({
        userId,
        type: demo.type,
        kind: demo.kind ?? null,
        para: demo.para,
        sourceUrl: demo.sourceUrl ?? null,
        rawText: demo.rawText ?? null,
        createdAt,
      })
      .returning();
    if (!item) continue;
    await completeItem(db, item, {
      title: demo.title,
      summary: demo.summary,
      cleanText: [demo.rawText, demo.summary].filter(Boolean).join("\n\n"),
      tags: [...demo.tags, DEMO_TAG],
    });
    const linked = (demo.people ?? []).flatMap((name) => personIds.get(name) ?? []);
    if (linked.length) {
      await db.insert(itemPeople).values(linked.map((personId) => ({ itemId: item.id, personId })));
    }
    if (demo.remindInDays !== undefined) {
      await db.insert(reminders).values({
        userId,
        itemId: item.id,
        remindAt: new Date(now.getTime() + demo.remindInDays * DAY_MS),
      });
      reminderCount += 1;
    }
  }
  return { items: DEMO_ITEMS.length, people: personIds.size, reminders: reminderCount };
}
