import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";

export interface Article {
  title: string | null;
  text: string;
}

/** Keeps prompts and chunks bounded; long reads are cut, not rejected. */
export const MAX_ARTICLE_CHARS = 40_000;

/** Tags whose content starts on its own line; everything else flows inline. */
const BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "DD",
  "DETAILS",
  "DIV",
  "DL",
  "DT",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "SUMMARY",
  "TABLE",
  "TR",
  "UL",
]);

/** Page chrome and non-text: never part of what the page says. */
const SKIP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "SVG",
  "CANVAS",
  "IFRAME",
  "BUTTON",
  "FORM",
  "SELECT",
  "NAV",
  "FOOTER",
]);

interface DomNode {
  nodeType: number;
  nodeName: string;
  textContent: string | null;
  childNodes: ArrayLike<DomNode>;
}

const collapse = (text: string) =>
  text
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/**
 * Visible text of a DOM subtree with line breaks between blocks. `textContent` glues
 * `<div>a</div><div>b</div>` into "ab", which turned landing pages into one long word.
 */
export function nodeText(root: DomNode): string {
  const parts: string[] = [];
  const walk = (node: DomNode) => {
    if (node.nodeType === 3) {
      parts.push(node.textContent ?? "");
      return;
    }
    if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
    const tag = node.nodeName.toUpperCase();
    if (SKIP_TAGS.has(tag)) return;
    if (tag === "BR") return void parts.push("\n");
    if (tag === "PRE") {
      parts.push("\n\n", node.textContent ?? "", "\n\n");
      return;
    }
    const block = BLOCK_TAGS.has(tag);
    const paragraph = block && /^(P|H[1-6]|BLOCKQUOTE|UL|OL|TABLE|SECTION|ARTICLE)$/.test(tag);
    if (block) parts.push(paragraph ? "\n\n" : "\n");
    if (tag === "LI") parts.push("- ");
    if (tag === "TD" || tag === "TH") parts.push(" ");
    for (const child of Array.from(node.childNodes)) walk(child);
    if (block) parts.push(paragraph ? "\n\n" : "\n");
  };
  walk(root);
  return collapse(parts.join(""));
}

/**
 * Main text of an HTML page (Readability, the engine of Firefox Reader View).
 * Falls back to the body without navigation and footer for pages Readability can't parse.
 */
export function extractArticle(html: string): Article {
  const { document } = parseHTML(html);
  const pageTitle = document.querySelector("title")?.textContent?.trim() || null;
  const ogTitle =
    document.querySelector('meta[property="og:title"]')?.getAttribute("content")?.trim() || null;
  // Readability mutates the DOM it reads, so the fallback gets its own copy.
  const fallback = parseHTML(html).document.body as unknown as DomNode | null;
  let parsed: { title?: string | null | undefined; content?: string | null | undefined } | null =
    null;
  try {
    parsed = new Readability(document as unknown as ConstructorParameters<typeof Readability>[0], {
      charThreshold: 200,
    }).parse();
  } catch {
    parsed = null;
  }
  const readable = parsed?.content
    ? nodeText(parseHTML(`<html><body>${parsed.content}</body></html>`).document.body as DomNode)
    : "";
  const text = readable || (fallback ? nodeText(fallback) : "");
  return {
    title: parsed?.title?.trim() || ogTitle || pageTitle,
    text: text.slice(0, MAX_ARTICLE_CHARS),
  };
}

/** Title of a Markdown file: front matter `name:`/`title:`, else its first heading. */
function markdownTitle(text: string): string | null {
  const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1];
  const named = front ? /^(?:name|title):\s*["']?(.+?)["']?\s*$/m.exec(front)?.[1] : undefined;
  return named?.trim() || /^#\s+(.+)$/m.exec(text)?.[1]?.trim() || null;
}

/** A fetched body that is a text or Markdown file rather than an HTML page. */
export function isPlainText(body: string, url: string): boolean {
  if (/\.(md|markdown|txt)$/i.test(new URL(url).pathname)) return true;
  return !/^\s*</.test(body);
}

/** Text of a fetched page: Markdown and plain text pass through, HTML goes through Readability. */
export function extractPage(body: string, url: string): Article {
  if (!isPlainText(body, url)) return extractArticle(body);
  const text = collapse(body.replace(/\r\n/g, "\n"));
  return { title: markdownTitle(text), text: text.slice(0, MAX_ARTICLE_CHARS) };
}

/**
 * Where to read a link from. A GitHub file page is a JavaScript app around the file;
 * its raw copy is the file itself (for SKILL.md and READMEs that is clean Markdown).
 */
export function readableUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.hostname === "github.com") {
    const blob = /^\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(parsed.pathname);
    if (blob) return `https://raw.githubusercontent.com/${blob[1]}/${blob[2]}/${blob[3]}`;
  }
  return url;
}
