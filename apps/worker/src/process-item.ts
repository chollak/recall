import type { AiProvider } from "@recall/ai";
import { analyzeItem } from "@recall/core/analyze";
import { extractArticle } from "@recall/core/extract";
import {
  claimItem,
  completeItem,
  type Database,
  type Item,
  listUserTagNames,
  releaseItem,
  setItemRawText,
  setItemStatus,
} from "@recall/db";
import { type Logger, withContextFields } from "@recall/observability";
import type { FetchPage } from "./fetch-page";
import { indexItem } from "./index-item";
import type { DownloadVoice } from "./telegram-files";

export interface ProcessDeps {
  db: Database;
  ai: AiProvider;
  fetchPage: FetchPage;
  logger: Logger;
  /** Without it (no bot token) voice items wait in the queue. */
  downloadVoice?: DownloadVoice | undefined;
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
      const article = extractArticle(await deps.fetchPage(item.sourceUrl));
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
        const analysis = await analyzeItem(deps.ai, {
          userId: item.userId,
          text,
          sourceUrl: item.sourceUrl,
          pageTitle,
          existingTags: await listUserTagNames(deps.db, item.userId),
        });
        // Index before marking ready: a failed embedding retries the whole item.
        const related = await indexItem(deps, { ...item, ...analysis, text });
        await completeItem(deps.db, item, { ...analysis, cleanText: text });
        deps.logger.info({ type: item.type, tags: analysis.tags, related }, "item processed");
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
