import type { AiProvider } from "@recall/ai";
import { analyzeItem } from "@recall/core/analyze";
import { extractPage, readableUrl } from "@recall/core/extract";
import {
  claimItem,
  completeItem,
  type Database,
  getItem,
  getUserById,
  type Item,
  linkPeopleToItem,
  listUserTagNames,
  releaseItem,
  scheduleReminder,
  setItemRawText,
  setItemStatus,
} from "@recall/db";
import { type Logger, withContextFields } from "@recall/observability";
import type { FetchPage } from "./fetch-page";
import { indexItem } from "./index-item";
import { formatWhen } from "./reminders";
import { savedNotice } from "./saved-notice";
import type { DownloadVoice } from "./telegram-files";
import type { EditMessage, SendMessage } from "./telegram-send";

export interface ProcessDeps {
  db: Database;
  ai: AiProvider;
  fetchPage: FetchPage;
  logger: Logger;
  /** Confirms scheduled reminders in Telegram; optional. */
  sendMessage?: SendMessage | undefined;
  /** Turns the bot's "saved" reply into title, tags and folder once processed; optional. */
  editMessage?: EditMessage | undefined;
  /** Without it (no bot token) voice items wait in the queue. */
  downloadVoice?: DownloadVoice | undefined;
  /** Called once the record is ready, e.g. to queue thought extraction; failures are logged. */
  onReady?: ((item: { id: string; userId: string }) => Promise<void>) | undefined;
}

export type ProcessOutcome = "ready" | "skipped" | "deferred";

export const ALL_TYPES: Item["type"][] = ["link", "note", "telegram_post", "voice"];

async function transcribe(item: Item, deps: ProcessDeps, download: DownloadVoice): Promise<string> {
  if (item.rawText) return item.rawText; // transcribed on an earlier attempt; don't pay twice
  if (!item.telegramFileId) throw new Error("voice item has no telegram file id");
  const { data, filename } = await download(item.telegramFileId);
  const transcript = (
    await deps.ai.transcribe(
      { data, filename, mimeType: "audio/ogg", durationSec: item.mediaDurationSec ?? undefined },
      { purpose: "transcribe_voice", userId: item.userId },
    )
  ).trim();
  if (!transcript) throw new Error("empty transcript");
  await setItemRawText(deps.db, item.id, transcript);
  return transcript;
}

async function sourceText(item: Item, deps: ProcessDeps) {
  if (item.type === "link" && item.sourceUrl) {
    try {
      const url = readableUrl(item.sourceUrl);
      const article = extractPage(await deps.fetchPage(url), url);
      const text = [item.rawText, article.text].filter(Boolean).join("\n\n");
      return { text, pageTitle: article.title };
    } catch (error) {
      // A page we can't read still has the URL and the user's comment worth tagging.
      deps.logger.warn(
        { err: error, url: item.sourceUrl },
        "page fetch failed, using message text",
      );
      return { text: item.rawText ?? item.sourceUrl, pageTitle: null };
    }
  }
  return { text: item.rawText ?? item.title ?? "", pageTitle: item.title };
}

/** fetch → extract → title, summary, tags → ready. Errors mark the item failed and rethrow for a retry. */
export function processItem(deps: ProcessDeps, itemId: string): Promise<ProcessOutcome> {
  return withContextFields({ itemId }, async () => {
    const item = await claimItem(deps.db, itemId);
    if (!item) return "skipped";
    if (item.type === "voice" && !deps.downloadVoice) {
      await releaseItem(deps.db, item.id);
      return "deferred";
    }
    return withContextFields({ userId: item.userId }, async () => {
      try {
        const { text, pageTitle } =
          item.type === "voice" && deps.downloadVoice
            ? { text: await transcribe(item, deps, deps.downloadVoice), pageTitle: null }
            : await sourceText(item, deps);
        if (!text.trim()) throw new Error("item has no text to analyse");
        const owner = await getUserById(deps.db, item.userId);
        const analysis = await analyzeItem(deps.ai, {
          userId: item.userId,
          text,
          sourceUrl: item.sourceUrl,
          pageTitle,
          existingTags: await listUserTagNames(deps.db, item.userId),
          timeZone: owner?.timezone,
        });
        // The user's own thoughts are kept tidied by AI; articles keep their extracted text.
        const ownThought = item.type === "note" || item.type === "voice";
        const cleanText = (ownThought && analysis.cleanText) || text;
        // Index before marking ready: a failed embedding retries the whole item.
        const related = await indexItem(deps, { ...item, ...analysis, text: cleanText });
        await completeItem(deps.db, item, {
          title: analysis.title,
          summary: analysis.summary,
          tags: analysis.tags,
          kind: analysis.kind,
          para: analysis.para,
          cleanText,
        });
        const people = await linkPeopleToItem(
          deps.db,
          item.userId,
          item.id,
          analysis.people,
          analysis.relations,
        );
        if (owner?.telegramId && deps.editMessage) {
          // Re-read: the bot stores its reply id after queueing, possibly after we claimed the item.
          const botReplyId = (await getItem(deps.db, item.userId, item.id))?.botReplyId;
          if (botReplyId) {
            const notice = savedNotice({
              title: analysis.title,
              tags: analysis.tags,
              para: analysis.para,
              people: analysis.people.map((p) => p.name),
            });
            // The record is ready either way; a stale chat message is not worth a retry.
            await deps
              .editMessage(owner.telegramId, botReplyId, notice)
              .catch((err: unknown) => deps.logger.warn({ err }, "saved notice not updated"));
          }
        }
        if (analysis.remindAt) {
          await scheduleReminder(deps.db, item.userId, item.id, analysis.remindAt);
          if (owner?.telegramId && deps.sendMessage) {
            const when = formatWhen(analysis.remindAt, owner.timezone);
            // The reminder is saved either way; a lost confirmation is not worth a retry.
            await deps
              .sendMessage(owner.telegramId, `⏰ Напомню ${when}: ${analysis.title}`)
              .catch((err: unknown) => deps.logger.warn({ err }, "reminder confirmation not sent"));
          }
        }
        await deps
          .onReady?.({ id: item.id, userId: item.userId })
          .catch((err: unknown) => deps.logger.warn({ err }, "follow-up not queued, sweep will"));
        deps.logger.info(
          {
            type: item.type,
            kind: analysis.kind,
            tags: analysis.tags,
            related,
            people: people.length,
            reminder: Boolean(analysis.remindAt),
          },
          "item processed",
        );
        return "ready";
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await setItemStatus(deps.db, item.id, "failed", message.slice(0, 500));
        deps.logger.error({ err: error }, "item processing failed");
        throw error;
      }
    });
  });
}
