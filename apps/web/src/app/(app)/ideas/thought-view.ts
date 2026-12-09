import type { ThoughtRelation } from "@recall/db";

export const RELATION_LABEL: Record<ThoughtRelation, string> = {
  develops: "развивает",
  contradicts: "спорит",
  example: "пример",
  similar: "о том же",
};

/** "12 нояб." in the user's zone; adds the year when it is not this year. */
export function shortDate(at: Date, timezone: string, now = new Date()): string {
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

/** Host name without "www.", or null for a missing or broken URL. */
export function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}
