import type { Item } from "@recall/db";

export const TYPE_LABEL: Record<Item["type"], string> = {
  link: "Ссылка",
  note: "Заметка",
  voice: "Голосовое",
  telegram_post: "Пост",
};

/** Human status; `ready` needs no badge. */
export function statusLabel(item: Pick<Item, "status" | "type">): string | null {
  switch (item.status) {
    case "new":
      return item.type === "voice" ? "ждёт расшифровки" : "в очереди на разбор";
    case "processing":
      return "разбираю…";
    case "failed":
      return "не удалось разобрать";
    case "ready":
      return null;
  }
}

/** `habr.com` from `https://www.habr.com/ru/articles/1`; null for anything that isn't http(s). */
export function domainOf(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol)) return null;
    return parsed.hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function displayTitle(item: Pick<Item, "title" | "sourceUrl" | "rawText">): string {
  const text = item.rawText?.trim();
  return item.title ?? (text ? text.slice(0, 120) : null) ?? item.sourceUrl ?? "Без названия";
}
