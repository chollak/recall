/** Sections of the app, in the order the navigation shows them. */
export const NAV = [
  { href: "/", label: "Лента", icon: "feed" },
  { href: "/search", label: "Поиск", icon: "search" },
  { href: "/chat", label: "Чат", icon: "chat" },
  { href: "/people", label: "Люди", icon: "people" },
] as const;

export type NavIcon = (typeof NAV)[number]["icon"];

/** Paths that belong to a section without starting with its href (record pages live in the feed). */
const ALSO: Record<string, readonly string[]> = { "/": ["/items"] };

/** Whether the section at `href` should be highlighted for the current `pathname`. */
export function isActive(pathname: string, href: string): boolean {
  const prefixes = [href, ...(ALSO[href] ?? [])];
  return prefixes.some((p) =>
    p === "/" ? pathname === "/" : pathname === p || pathname.startsWith(`${p}/`),
  );
}
