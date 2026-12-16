import type { AiProvider } from "@recall/ai";
import { composeProfile } from "@recall/core/profile";
import { type Database, listOwnNotesSince, listUsersDueProfile, setProfile } from "@recall/db";
import type { Logger } from "@recall/observability";

/** The profile is rewritten at most this often. */
export const PROFILE_EVERY_MS = 7 * 24 * 60 * 60_000;
/** Fewer new own notes than this is not worth a rewrite. */
export const PROFILE_MIN_NOTES = 3;
/** Users per sweep: the sweep runs every minute, so the backlog clears quickly anyway. */
const USERS_PER_SWEEP = 2;

/**
 * Rewrites the owner profile of users whose profile is a week old (or missing) and who wrote
 * enough of their own notes since. The stamp moves even when nothing changed, so an
 * unchanged profile is not asked about again for a week. A failure is logged and retried
 * on a later sweep.
 */
export async function refreshProfiles(
  deps: { db: Database; ai: AiProvider; logger: Logger },
  now = new Date(),
): Promise<number> {
  const due = await listUsersDueProfile(deps.db, {
    olderThan: new Date(now.getTime() - PROFILE_EVERY_MS),
    minNotes: PROFILE_MIN_NOTES,
    limit: USERS_PER_SWEEP,
  });
  let changed = 0;
  for (const user of due) {
    try {
      const notes = await listOwnNotesSince(deps.db, user.userId, user.profileAt, 40);
      const profile = await composeProfile(deps.ai, {
        userId: user.userId,
        current: user.profile,
        notes,
      });
      await setProfile(deps.db, user.userId, profile ?? user.profile, now);
      if (profile) changed += 1;
    } catch (err) {
      deps.logger.warn({ err, user_id: user.userId }, "owner profile not refreshed");
    }
  }
  return changed;
}
