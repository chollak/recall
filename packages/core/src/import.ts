import { z } from "zod";

/** One file brings at most this many items, so a stray export can't queue a fortune in AI calls. */
export const MAX_IMPORT_ITEMS = 1_000;

export interface ImportedItem {
  type: "link" | "note" | "telegram_post";
  sourceUrl: string | null;
  rawText: string | null;
  title: string | null;
  createdAt: Date;
}

const isHttpUrl = (value: string) => {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const decodeEntities = (text: string) =>
  text.replace(/&(#x?[0-9a-f]+|\w+);/gi, (whole, code: string) => {
    if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? whole;
    const n =
      code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
  });

/**
 * Browser bookmarks export (the Netscape HTML format every browser writes): one link per
 * `<A HREF>`, with ADD_DATE when present. Duplicate and non-web links are dropped.
 * Parsed with patterns, not a DOM: the format is flat and DOM parsers keep its uppercase
 * attribute names.
 */
export function parseBookmarksHtml(html: string, now = new Date()): ImportedItem[] {
  const seen = new Set<string>();
  const result: ImportedItem[] = [];
  for (const [, attrs = "", inner = ""] of html.matchAll(/<a\s([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attr = (name: string) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i").exec(attrs)?.[1];
    const url = decodeEntities(attr("href") ?? "").trim();
    if (!isHttpUrl(url) || seen.has(url)) continue;
    seen.add(url);
    const added = Number(attr("add_date"));
    const title = decodeEntities(inner.replace(/<[^>]*>/g, "")).trim();
    result.push({
      type: "link",
      sourceUrl: url,
      rawText: null,
      title: title || null,
      createdAt: added > 0 ? new Date(added * 1000) : now,
    });
    if (result.length === MAX_IMPORT_ITEMS) break;
  }
  return result;
}

const textPart = z.union([
  z.string(),
  z.object({ type: z.string(), text: z.string(), href: z.string().optional() }),
]);

/** The parts of a Telegram Desktop "Export chat history" (JSON) message we use. */
const telegramExport = z.object({
  messages: z.array(
    z.object({
      type: z.string(),
      date_unixtime: z.string().optional(),
      forwarded_from: z.string().nullable().optional(),
      text: z.union([z.string(), z.array(textPart)]),
    }),
  ),
});

/**
 * Saved Messages (or any chat) exported from Telegram Desktop as JSON. A message that is
 * only a link becomes a link; a forward becomes a post; anything else a note.
 * Throws a ZodError when the file is not such an export.
 */
export function parseTelegramExport(json: unknown, now = new Date()): ImportedItem[] {
  const { messages } = telegramExport.parse(json);
  const result: ImportedItem[] = [];
  for (const message of messages) {
    if (message.type !== "message") continue;
    const parts = typeof message.text === "string" ? [message.text] : message.text;
    const text = parts
      .map((p) => (typeof p === "string" ? p : p.text))
      .join("")
      .trim();
    if (!text) continue;
    const links = parts.flatMap((p) => {
      if (typeof p === "string") return [];
      const url = p.href ?? (p.type === "link" ? p.text : "");
      return isHttpUrl(url) ? [url] : [];
    });
    const unix = Number(message.date_unixtime);
    const createdAt = unix > 0 ? new Date(unix * 1000) : now;
    const onlyLink = links.length === 1 && text === links[0];
    result.push({
      type: onlyLink ? "link" : message.forwarded_from ? "telegram_post" : "note",
      sourceUrl: links[0] ?? null,
      rawText: onlyLink ? null : text,
      title: null,
      createdAt,
    });
    if (result.length === MAX_IMPORT_ITEMS) break;
  }
  return result;
}

/** Picks the parser by content: JSON is a Telegram export, anything else bookmarks HTML. */
export function parseImportFile(content: string, now = new Date()): ImportedItem[] {
  const trimmed = content.trimStart();
  if (trimmed.startsWith("{")) return parseTelegramExport(JSON.parse(trimmed), now);
  return parseBookmarksHtml(content, now);
}
