import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";

export interface Article {
  title: string | null;
  text: string;
}

/** Keeps prompts and chunks bounded; long reads are cut, not rejected. */
export const MAX_ARTICLE_CHARS = 40_000;

const collapse = (text: string) =>
  text
    .replace(/[ \t ]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/**
 * Main text of an HTML page (Readability, the engine of Firefox Reader View).
 * Falls back to the whole body text for pages Readability can't parse.
 */
export function extractArticle(html: string): Article {
  const { document } = parseHTML(html);
  const pageTitle = document.querySelector("title")?.textContent?.trim() || null;
  const ogTitle =
    document.querySelector('meta[property="og:title"]')?.getAttribute("content")?.trim() || null;
  let parsed: {
    title?: string | null | undefined;
    textContent?: string | null | undefined;
  } | null = null;
  try {
    // Readability mutates the DOM it reads; the document is throwaway.
    parsed = new Readability(document as unknown as ConstructorParameters<typeof Readability>[0], {
      charThreshold: 200,
    }).parse();
  } catch {
    parsed = null;
  }
  const text = collapse(parsed?.textContent || document.body?.textContent || "");
  return {
    title: parsed?.title?.trim() || ogTitle || pageTitle,
    text: text.slice(0, MAX_ARTICLE_CHARS),
  };
}
