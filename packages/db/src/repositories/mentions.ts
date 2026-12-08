import { and, eq, sql } from "drizzle-orm";
import type { Database } from "../client";
import { itemPeople, people, reminders } from "../schema";

/**
 * Links people the AI found in an item, matching existing people by full name, first name
 * or alias (case-insensitive) and creating the rest. Returns the linked person ids.
 */
export async function linkPeopleToItem(
  db: Database,
  userId: string,
  itemId: string,
  mentioned: { name: string; context: string }[],
): Promise<string[]> {
  const ids: string[] = [];
  for (const { name, context } of mentioned) {
    const lower = name.toLowerCase();
    const [existing] = await db
      .select({ id: people.id })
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
    const id =
      existing?.id ??
      (
        await db
          .insert(people)
          .values({ userId, name, notes: context || null })
          .returning({ id: people.id })
      )[0]?.id;
    if (!id || ids.includes(id)) continue;
    ids.push(id);
    await db.insert(itemPeople).values({ itemId, personId: id }).onConflictDoNothing();
  }
  return ids;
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
