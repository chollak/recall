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
  setItemStatus,
} from "@recall/db";
import { type Logger, withContextFields } from "@recall/observability";
import type { FetchPage } from "./fetch-page";
import { indexItem } from "./index-item";

export interface ProcessDeps {
  db: Database;
  ai: AiProvider;
  fetchPage: FetchPage;
  logger: Logger;
}

export type ProcessOutcome = "ready" | "skipped" | "deferred";

/** Item types this worker processes now; voice waits for transcription (T7). */
export const PROCESSABLE_TYPES: Item["type"][] = ["link", "note", "telegram_post"];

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
    if (!PROCESSABLE_TYPES.includes(item.type)) {
      await releaseItem(deps.db, item.id);
      return "deferred";
    }
    return withContextFields({ userId: item.userId }, async () => {
      try {
        const { text, pageTitle } = await sourceText(item, deps);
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
