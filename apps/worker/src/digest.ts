import type { AiProvider } from "@recall/ai";
import { composeDigest, dueDigestWeek } from "@recall/core/digest";
import {
  claimDigest,
  completeDigest,
  type Database,
  listDigestRecipients,
  listItemsForDigest,
  releaseDigest,
} from "@recall/db";
import type { Logger } from "@recall/observability";
import type { SendMessage } from "./telegram-send";

/** Fewer saved items than this and the week is skipped: a digest of one link is noise. */
export const MIN_DIGEST_ITEMS = 3;

/**
 * Sends the weekly digest to every user for whom it is Sunday evening and who has not
 * had this week's digest yet. A failure releases the week, so the next sweep retries.
 */
export async function sendWeeklyDigests(
  deps: { db: Database; ai: AiProvider; sendMessage: SendMessage; logger: Logger },
  now = new Date(),
): Promise<number> {
  let sent = 0;
  for (const user of await listDigestRecipients(deps.db)) {
    const week = dueDigestWeek(now, user.timezone);
    if (!week) continue;
    const digestId = await claimDigest(deps.db, user.userId, week.from);
    if (!digestId) continue;
    try {
      const items = await listItemsForDigest(deps.db, user.userId, week);
      if (items.length < MIN_DIGEST_ITEMS) {
        await completeDigest(deps.db, user.userId, digestId, {
          text: null,
          itemCount: items.length,
          sentAt: null,
        });
        continue;
      }
      const text = await composeDigest(deps.ai, { userId: user.userId, items });
      await deps.sendMessage(user.telegramId, text);
      await completeDigest(deps.db, user.userId, digestId, {
        text,
        itemCount: items.length,
        sentAt: new Date(),
      });
      sent += 1;
    } catch (err) {
      deps.logger.warn({ err, user_id: user.userId }, "weekly digest failed, will retry");
      await releaseDigest(deps.db, user.userId, digestId);
    }
  }
  return sent;
}
