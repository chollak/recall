import { and, asc, eq, isNotNull } from "drizzle-orm";
import type { Database } from "../client";
import { briefs, users } from "../schema";

export interface BriefRecipient {
  userId: string;
  telegramId: number;
  timezone: string;
  briefHour: number;
}

/** Users the bot can write to who have not turned the morning brief off. */
export async function listBriefRecipients(db: Database): Promise<BriefRecipient[]> {
  const rows = await db
    .select({
      userId: users.id,
      telegramId: users.telegramId,
      timezone: users.timezone,
      briefHour: users.briefHour,
    })
    .from(users)
    .where(and(isNotNull(users.telegramId), eq(users.briefEnabled, true)))
    .orderBy(asc(users.createdAt));
  return rows.flatMap((r) => (r.telegramId === null ? [] : [{ ...r, telegramId: r.telegramId }]));
}

/** Claims the user's brief for a local day. Returns the row id, or null when already claimed. */
export async function claimBrief(
  db: Database,
  userId: string,
  day: string,
): Promise<string | null> {
  const [row] = await db
    .insert(briefs)
    .values({ userId, day })
    .onConflictDoNothing({ target: [briefs.userId, briefs.day] })
    .returning({ id: briefs.id });
  return row?.id ?? null;
}

export async function completeBrief(
  db: Database,
  userId: string,
  briefId: string,
  result: { text: string | null; sentAt: Date | null },
): Promise<void> {
  await db
    .update(briefs)
    .set(result)
    .where(and(eq(briefs.id, briefId), eq(briefs.userId, userId)));
}

/** Drops a claim after a failure, so the next sweep tries again. */
export async function releaseBrief(db: Database, userId: string, briefId: string): Promise<void> {
  await db.delete(briefs).where(and(eq(briefs.id, briefId), eq(briefs.userId, userId)));
}

/** Morning brief on/off and its local hour (0–23). */
export async function setBriefSettings(
  db: Database,
  userId: string,
  settings: { enabled: boolean; hour: number },
): Promise<void> {
  const hour = Math.min(23, Math.max(0, Math.round(settings.hour)));
  await db
    .update(users)
    .set({ briefEnabled: settings.enabled, briefHour: hour })
    .where(eq(users.id, userId));
}
