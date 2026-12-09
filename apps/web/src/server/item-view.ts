import type { Item } from "@recall/db";

export const TYPE_LABEL: Record<Item["type"], string> = {
  link: "Ссылка",
  note: "Заметка",
  voice: "Голосовое",
  telegram_post: "Пост",
};

/** PARA folders in the order the feed tabs show them. */
export const PARA_LABEL: Record<Item["para"], string> = {
  inbox: "Входящие",
  project: "Проекты",
  area: "Сферы",
  resource: "Ресурсы",
  archive: "Архив",
};

export const KIND_LABEL: Record<NonNullable<Item["kind"]>, string> = {
  idea: "Идея",
  task: "Задача",
  note: "Заметка",
  reminder: "Напоминание",
  contact: "Контакт",
};

/** Tailwind colour of the dot that marks each kind on cards, so kinds read at a glance. */
export const KIND_DOT: Record<NonNullable<Item["kind"]>, string> = {
  idea: "bg-amber-400",
  task: "bg-blue-500",
  note: "bg-neutral-400",
  reminder: "bg-rose-500",
  contact: "bg-emerald-500",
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

/** Why a related record is shown: the tags it shares with this one, else closeness in meaning. */
export function relatedReason(own: string[], theirs: string[]): string {
  const shared = theirs.filter((t) => own.includes(t));
  return shared.length > 0
    ? `общие теги: ${shared
        .slice(0, 3)
        .map((t) => `#${t}`)
        .join(" ")}`
    : "похоже по смыслу";
}
