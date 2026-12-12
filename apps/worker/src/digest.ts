import type { AiProvider } from "@recall/ai";
import { composeDigest, dueDigestWeek } from "@recall/core/digest";
import { composeTopicLint, STALE_DAYS } from "@recall/core/topic-lint";
import {
  claimDigest,
  completeDigest,
  type Database,
  listDigestRecipients,
  listItemsForDigest,
  releaseDigest,
  topicLintStats,
} from "@recall/db";
import type { Logger } from "@recall/observability";
import type { SendMessage } from "./telegram-send";

/** Fewer saved items than this and the week is skipped: a digest of one link is noise. */
export const MIN_DIGEST_ITEMS = 3;

/**
 * Sends the weekly digest, followed by the topic pages check, to every user for whom it is Sunday evening and who has not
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
      const lint = composeTopicLint(
        await topicLintStats(deps.db, user.userId, week, {
          staleBefore: new Date(now.getTime() - STALE_DAYS * 86_400_000),
        }),
        now,
      );
      if (items.length < MIN_DIGEST_ITEMS && !lint) {
        await completeDigest(deps.db, user.userId, digestId, {
          text: null,
          itemCount: items.length,
          sentAt: null,
        });
        continue;
      }
      // A quiet week still gets the topic check, without the AI-written part.
      const digest =
        items.length >= MIN_DIGEST_ITEMS
          ? await composeDigest(deps.ai, { userId: user.userId, items })
          : null;
      const text = [digest, lint].filter(Boolean).join("\n\n");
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
