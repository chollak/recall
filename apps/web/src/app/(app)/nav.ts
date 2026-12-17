/** Sections of the app, in the order the navigation shows them. */
export const NAV = [
  { href: "/", label: "Сегодня", icon: "today" },
  { href: "/ideas", label: "Идеи", icon: "ideas" },
  { href: "/search", label: "Спросить", icon: "search" },
  { href: "/people", label: "Люди", icon: "people" },
  { href: "/library", label: "Библиотека", icon: "library" },
] as const;

export type NavIcon = (typeof NAV)[number]["icon"];

/** Paths that belong to a section without starting with its href (record pages live in the library). */
const ALSO: Record<string, readonly string[]> = {
  "/": ["/activity"],
  "/library": ["/items", "/inbox"],
  "/search": ["/chat"],
  "/ideas": ["/topics"],
};

/** Whether the section at `href` should be highlighted for the current `pathname`. */
export function isActive(pathname: string, href: string): boolean {
  const prefixes = [href, ...(ALSO[href] ?? [])];
  return prefixes.some((p) =>
    p === "/" ? pathname === "/" : pathname === p || pathname.startsWith(`${p}/`),
  );
}
