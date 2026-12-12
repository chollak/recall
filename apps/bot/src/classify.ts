import type { Message, MessageEntity } from "grammy/types";

/** What a Telegram message becomes in the base, before any AI processing. */
export type Capture =
  | { type: "link"; sourceUrl: string; rawText: string | null }
  | { type: "note"; rawText: string }
  | { type: "telegram_post"; rawText: string | null; sourceUrl: string | null; title: string }
  | { type: "voice"; telegramFileId: string; mediaDurationSec: number };

/** Longer comments around a URL make the message a note that mentions a link, not a bookmark. */
const LINK_COMMENT_LIMIT = 280;

/** Up to this many links of one message become separate records. */
export const MAX_LINKS_PER_MESSAGE = 10;

/** One spelling per page: no #fragment, no utm_* tracking, no trailing slash on a path. */
export function normalizeUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  parsed.hash = "";
  for (const key of [...parsed.searchParams.keys()]) {
    if (/^utm_/i.test(key)) parsed.searchParams.delete(key);
  }
  if (parsed.pathname.length > 1) parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  return parsed.href;
}

function urlsIn(text: string, entities: MessageEntity[] | undefined): string[] {
  const urls: string[] = [];
  for (const entity of entities ?? []) {
    if (entity.type === "text_link") urls.push(entity.url);
    if (entity.type === "url") {
      // Entity offsets are in UTF-16 code units, which is what String#slice uses.
      const raw = text.slice(entity.offset, entity.offset + entity.length);
      urls.push(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    }
  }
  return [...new Set(urls.map(normalizeUrl))];
}

function stripUrls(text: string, entities: MessageEntity[] | undefined): string {
  let rest = text;
  const ranges = (entities ?? [])
    .filter((e) => e.type === "url")
    .sort((a, b) => b.offset - a.offset);
  for (const e of ranges) rest = rest.slice(0, e.offset) + rest.slice(e.offset + e.length);
  return rest.trim();
}

/**
 * Every link of a message saved as a bookmark, in order, without repeats. A message with
 * several links is several bookmarks sharing the user's comment.
 */
export function linkUrls(message: Message): string[] {
  const text = message.text ?? message.caption ?? "";
  return urlsIn(text, message.entities ?? message.caption_entities).slice(0, MAX_LINKS_PER_MESSAGE);
}

/** Pure mapping from a Telegram message to a capture; `null` means we can't save it yet. */
export function classifyMessage(message: Message): Capture | null {
  const voice = message.voice ?? message.audio;
  if (voice) {
    return { type: "voice", telegramFileId: voice.file_id, mediaDurationSec: voice.duration };
  }

  const text = message.text ?? message.caption ?? "";
  const entities = message.entities ?? message.caption_entities;

  // Anything forwarded is someone else's words: saved as a post, never "tidied" as the user's own.
  const origin = message.forward_origin;
  if (origin?.type === "channel") {
    const { chat } = origin;
    const sourceUrl = chat.username ? `https://t.me/${chat.username}/${origin.message_id}` : null;
    return { type: "telegram_post", rawText: text || null, sourceUrl, title: chat.title };
  }
  if (origin) {
    if (!text.trim()) return null;
    const author =
      origin.type === "user"
        ? [origin.sender_user.first_name, origin.sender_user.last_name].filter(Boolean).join(" ")
        : origin.type === "hidden_user"
          ? origin.sender_user_name
          : (origin.sender_chat.title ?? "Чат");
    const [firstUrl] = urlsIn(text, entities);
    return {
      type: "telegram_post",
      rawText: text.trim(),
      sourceUrl: firstUrl ?? null,
      title: author,
    };
  }

  if (!text.trim()) return null;

  const [firstUrl] = urlsIn(text, entities);
  if (firstUrl) {
    const comment = stripUrls(text, entities);
    if (comment.length <= LINK_COMMENT_LIMIT) {
      return { type: "link", sourceUrl: firstUrl, rawText: comment || null };
    }
  }
  return { type: "note", rawText: text.trim() };
}
