import { and, asc, eq, gte, isNotNull, lt, sql } from "drizzle-orm";
import type { Database } from "../client";
import { digests, items, users } from "../schema";

export interface DigestRecipient {
  userId: string;
  telegramId: number;
  timezone: string;
}

export interface DigestItem {
  id: string;
  title: string | null;
  summary: string | null;
  kind: string | null;
  sourceUrl: string | null;
}

/** Users the bot can write to. */
export async function listDigestRecipients(db: Database): Promise<DigestRecipient[]> {
  const rows = await db
    .select({ userId: users.id, telegramId: users.telegramId, timezone: users.timezone })
    .from(users)
    .where(isNotNull(users.telegramId))
    .orderBy(asc(users.createdAt));
  return rows.flatMap((r) => (r.telegramId === null ? [] : [{ ...r, telegramId: r.telegramId }]));
}

/**
 * Claims the user's digest for the week by inserting its row. Returns the row id, or null
 * when another run already claimed (or sent) it.
 */
export async function claimDigest(
  db: Database,
  userId: string,
  periodStart: Date,
): Promise<string | null> {
  const [row] = await db
    .insert(digests)
    .values({ userId, periodStart })
    .onConflictDoNothing({ target: [digests.userId, digests.periodStart] })
    .returning({ id: digests.id });
  return row?.id ?? null;
}

export async function completeDigest(
  db: Database,
  userId: string,
  digestId: string,
  result: { text: string | null; itemCount: number; sentAt: Date | null },
): Promise<void> {
  await db
    .update(digests)
    .set(result)
    .where(and(eq(digests.id, digestId), eq(digests.userId, userId)));
}

/** Drops a claim after a failure, so the next sweep tries again. */
export async function releaseDigest(db: Database, userId: string, digestId: string): Promise<void> {
  await db.delete(digests).where(and(eq(digests.id, digestId), eq(digests.userId, userId)));
}

/** Ready items the user saved in [from, to), oldest first. */
export async function listItemsForDigest(
  db: Database,
  userId: string,
  range: { from: Date; to: Date },
  limit = 60,
): Promise<DigestItem[]> {
  return db
    .select({
      id: items.id,
      title: items.title,
      summary: items.summary,
      kind: sql<string | null>`${items.kind}::text`,
      sourceUrl: items.sourceUrl,
    })
    .from(items)
    .where(
      and(
        eq(items.userId, userId),
        eq(items.status, "ready"),
        gte(items.createdAt, range.from),
        lt(items.createdAt, range.to),
      ),
    )
    .orderBy(asc(items.createdAt))
    .limit(limit);
}

/** Past digests that had something in them, newest first. */
export async function listDigests(
  db: Database,
  userId: string,
  limit = 10,
): Promise<{ id: string; periodStart: Date; itemCount: number; text: string | null }[]> {
  return db
    .select({
      id: digests.id,
      periodStart: digests.periodStart,
      itemCount: digests.itemCount,
      text: digests.text,
    })
    .from(digests)
    .where(and(eq(digests.userId, userId), isNotNull(digests.text)))
    .orderBy(sql`${digests.periodStart} desc`)
    .limit(limit);
}
