import type { TopicListEntry } from "@recall/db";

type Kind = TopicListEntry["kind"];

/** Section titles on «Темы», in the order they are shown; empty sections are hidden. */
export const KIND_SECTIONS: readonly { kind: Kind; title: string }[] = [
  { kind: "project", title: "Проекты" },
  { kind: "person", title: "Люди" },
  { kind: "topic", title: "Темы" },
];

/** A short tag next to a page's title; ordinary topic pages have none. */
export const KIND_BADGE: Record<Kind, string | null> = {
  topic: null,
  person: "Человек",
  project: "Проект",
};

/** Splits pages by kind; a page sits in its parent's section, so subpages stay with it. */
export function groupByKind<T extends { kind: Kind }>(roots: T[]): Map<Kind, T[]> {
  const out = new Map<Kind, T[]>();
  for (const r of roots) out.set(r.kind, [...(out.get(r.kind) ?? []), r]);
  return out;
}

/** The «## История» heading the Go program appends to page text (go/internal/topics). */
const HISTORY = "## История";

/**
 * Page text without the «История» section, for pages whose history the site shows from the
 * facts table instead.
 */
export function stripHistory(body: string): string {
  const i = body.indexOf(`\n${HISTORY}`);
  if (i >= 0) return body.slice(0, i).trim();
  return body.startsWith(HISTORY) ? "" : body;
}

/** «10 мар 2026», or without the year when it is the current one. */
export function factDate(at: Date, timezone: string, now = new Date()): string {
  const sameYear =
    at.toLocaleDateString("en-CA", { timeZone: timezone, year: "numeric" }) ===
    now.toLocaleDateString("en-CA", { timeZone: timezone, year: "numeric" });
  return at.toLocaleDateString("ru-RU", {
    timeZone: timezone,
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}
