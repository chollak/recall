import { and, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { Database } from "../client";
import { items, users } from "../schema";

/** The owner profile is never longer than this; longer text is cut on save. */
export const PROFILE_MAX_CHARS = 3_600;

export interface OwnNote {
  createdAt: Date;
  text: string;
}

export async function getProfile(db: Database, userId: string): Promise<string | null> {
  const [row] = await db
    .select({ profile: users.profile })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row?.profile?.trim() || null;
}

/** Saves the profile (empty text clears it) and stamps when it was written. */
export async function setProfile(
  db: Database,
  userId: string,
  profile: string | null,
  at = new Date(),
): Promise<void> {
  const text = profile?.trim().slice(0, PROFILE_MAX_CHARS) || null;
  await db.update(users).set({ profile: text, profileAt: at }).where(eq(users.id, userId));
}

/**
 * Users whose profile is older than `olderThan` (or never written) and who have written at
 * least `minNotes` notes of their own since, oldest profile first.
 */
export async function listUsersDueProfile(
  db: Database,
  options: { olderThan: Date; minNotes: number; limit: number },
): Promise<{ userId: string; profile: string | null; profileAt: Date | null }[]> {
  const ownSince = db
    .select({ n: sql<number>`count(*)::int` })
    .from(items)
    .where(
      and(
        eq(items.userId, users.id),
        inArray(items.type, ["note", "voice"]),
        eq(items.status, "ready"),
        or(isNull(users.profileAt), gt(items.createdAt, users.profileAt)),
      ),
    );
  const rows = await db
    .select({ userId: users.id, profile: users.profile, profileAt: users.profileAt })
    .from(users)
    .where(
      and(
        or(isNull(users.profileAt), lt(users.profileAt, options.olderThan)),
        sql`(${ownSince}) >= ${options.minNotes}`,
      ),
    )
    .orderBy(sql`${users.profileAt} asc nulls first`)
    .limit(options.limit);
  return rows;
}

/** The user's own notes and voice messages written after `since`, newest first. */
export async function listOwnNotesSince(
  db: Database,
  userId: string,
  since: Date | null,
  limit: number,
): Promise<OwnNote[]> {
  const rows = await db
    .select({
      createdAt: items.createdAt,
      cleanText: items.cleanText,
      rawText: items.rawText,
      summary: items.summary,
    })
    .from(items)
    .where(
      and(
        eq(items.userId, userId),
        inArray(items.type, ["note", "voice"]),
        eq(items.status, "ready"),
        since ? gt(items.createdAt, since) : undefined,
      ),
    )
    .orderBy(desc(items.createdAt))
    .limit(limit);
  return rows.flatMap((r) => {
    const text = (r.cleanText ?? r.rawText ?? r.summary ?? "").trim();
    return text ? [{ createdAt: r.createdAt, text }] : [];
  });
}
