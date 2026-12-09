import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import type { Database } from "../client";
import { items, reminders, users } from "../schema";

export interface ReminderDelivery {
  reminderId: string;
  telegramId: number | null;
  timezone: string;
  title: string | null;
  text: string | null;
}

/**
 * Takes due reminders for delivery and marks them sent in the same statement, so two
 * workers never send one reminder twice. A failed send goes back with `releaseReminder`.
 */
export async function claimDueReminders(
  db: Database,
  now: Date,
  limit = 50,
): Promise<ReminderDelivery[]> {
  const due = db
    .select({ id: reminders.id })
    .from(reminders)
    .where(and(eq(reminders.status, "pending"), lte(reminders.remindAt, now)))
    .orderBy(asc(reminders.remindAt))
    .limit(limit)
    .for("update", { skipLocked: true });
  const claimed = await db
    .update(reminders)
    .set({ status: "sent" })
    .where(inArray(reminders.id, due))
    .returning({ id: reminders.id });
  if (claimed.length === 0) return [];
  return db
    .select({
      reminderId: reminders.id,
      telegramId: users.telegramId,
      timezone: users.timezone,
      title: items.title,
      text: sql<string | null>`coalesce(${items.cleanText}, ${items.rawText})`,
    })
    .from(reminders)
    .innerJoin(items, eq(items.id, reminders.itemId))
    .innerJoin(users, eq(users.id, reminders.userId))
    .where(
      inArray(
        reminders.id,
        claimed.map((c) => c.id),
      ),
    );
}

export async function releaseReminder(db: Database, reminderId: string): Promise<void> {
  await db
    .update(reminders)
    .set({ status: "pending" })
    .where(and(eq(reminders.id, reminderId), eq(reminders.status, "sent")));
}

/** Upcoming reminders for the user, soonest first. */
export async function listUpcomingReminders(
  db: Database,
  userId: string,
  limit = 20,
): Promise<{ id: string; remindAt: Date; itemId: string; title: string | null }[]> {
  return db
    .select({
      id: reminders.id,
      remindAt: reminders.remindAt,
      itemId: reminders.itemId,
      title: items.title,
    })
    .from(reminders)
    .innerJoin(items, eq(items.id, reminders.itemId))
    .where(and(eq(reminders.userId, userId), eq(reminders.status, "pending")))
    .orderBy(asc(reminders.remindAt))
    .limit(limit);
}

/** Closes a reminder as done or cancelled; false if it isn't the user's or is already closed. */
export async function closeReminder(
  db: Database,
  userId: string,
  reminderId: string,
  status: "done" | "cancelled",
): Promise<boolean> {
  const rows = await db
    .update(reminders)
    .set({ status })
    .where(
      and(
        eq(reminders.id, reminderId),
        eq(reminders.userId, userId),
        inArray(reminders.status, ["pending", "sent"]),
      ),
    )
    .returning({ id: reminders.id });
  return rows.length > 0;
}

/** Moves an open reminder to a new time and makes it pending again. */
export async function snoozeReminder(
  db: Database,
  userId: string,
  reminderId: string,
  until: Date,
): Promise<boolean> {
  const rows = await db
    .update(reminders)
    .set({ status: "pending", remindAt: until })
    .where(
      and(
        eq(reminders.id, reminderId),
        eq(reminders.userId, userId),
        inArray(reminders.status, ["pending", "sent"]),
      ),
    )
    .returning({ id: reminders.id });
  return rows.length > 0;
}
