import type { AiProvider } from "@recall/ai";
import { briefQuestion, composeBrief, dueBriefDay, upcomingBirthdays } from "@recall/core/brief";
import {
  claimBrief,
  completeBrief,
  countThoughts,
  type Database,
  getProfile,
  listBirthdays,
  listBriefRecipients,
  markThoughtsShown,
  pickThoughtsToResurface,
  releaseBrief,
} from "@recall/db";
import type { Logger } from "@recall/observability";
import type { SendMessage } from "./telegram-send";

/** How many old thoughts come back each morning. */
export const BRIEF_THOUGHTS = 3;

/**
 * Sends the morning brief to every user whose brief hour has come today: up to three old
 * thoughts worth remembering, a question about them, and how many new thoughts wait.
 * Nothing to say means no message. A failure releases the day, so the next sweep retries.
 */
export async function sendMorningBriefs(
  deps: { db: Database; ai: AiProvider; sendMessage: SendMessage; logger: Logger },
  now = new Date(),
): Promise<number> {
  let sent = 0;
  for (const user of await listBriefRecipients(deps.db)) {
    const day = dueBriefDay(now, user.timezone, user.briefHour);
    if (!day) continue;
    const briefId = await claimBrief(deps.db, user.userId, day);
    if (!briefId) continue;
    try {
      const thoughts = await pickThoughtsToResurface(deps.db, user.userId, {
        now,
        limit: BRIEF_THOUGHTS,
      });
      const pending = (await countThoughts(deps.db, user.userId)).proposed;
      const birthdays = upcomingBirthdays(await listBirthdays(deps.db, user.userId), day, 3);
      if (thoughts.length === 0 && pending === 0 && birthdays.length === 0) {
        await completeBrief(deps.db, user.userId, briefId, { text: null, sentAt: null });
        continue;
      }
      const question = await briefQuestion(deps.ai, {
        userId: user.userId,
        thoughts,
        profile: await getProfile(deps.db, user.userId),
      });
      const text = composeBrief({
        thoughts,
        question,
        pending,
        birthdays,
        timeZone: user.timezone,
      });
      await deps.sendMessage(user.telegramId, text);
      await markThoughtsShown(
        deps.db,
        user.userId,
        thoughts.map((t) => t.id),
        now,
      );
      await completeBrief(deps.db, user.userId, briefId, { text, sentAt: new Date() });
      sent += 1;
    } catch (err) {
      deps.logger.warn({ err, user_id: user.userId }, "morning brief failed, will retry");
      await releaseBrief(deps.db, user.userId, briefId);
    }
  }
  return sent;
}
