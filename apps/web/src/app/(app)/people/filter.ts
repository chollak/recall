import type { Person } from "@recall/db";

export type PeopleScope = "all" | "direct" | "through";

export const SCOPE_LABEL: Record<PeopleScope, string> = {
  all: "Все",
  direct: "Знаю лично",
  through: "Через знакомых",
};

const fold = (s: string) => s.toLowerCase().replaceAll("ё", "е");

/** People whose name, other names, notes, how-met or tags contain `q`, within `scope`. */
export function filterPeople<
  P extends Pick<Person, "name" | "aliases" | "notes" | "howMet" | "tags" | "knownDirectly">,
>(people: P[], q: string, scope: PeopleScope): P[] {
  const needle = fold(q.trim());
  return people.filter((p) => {
    if (scope === "direct" && !p.knownDirectly) return false;
    if (scope === "through" && p.knownDirectly) return false;
    if (!needle) return true;
    const hay = [p.name, ...p.aliases, p.notes ?? "", p.howMet ?? "", ...p.tags].map(fold);
    return hay.some((h) => h.includes(needle));
  });
}

/** A Telegram share link with a ready request to introduce the user to `target`. */
export function introRequestLink(via: string, target: string): string {
  const text = `Привет, ${via}! Можешь познакомить меня с ${target}? Расскажу, зачем.`;
  return `https://t.me/share/url?url=${encodeURIComponent(" ")}&text=${encodeURIComponent(text)}`;
}
