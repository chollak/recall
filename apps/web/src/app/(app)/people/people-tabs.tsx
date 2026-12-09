import Link from "next/link";

const TABS = [
  { id: "list", href: "/people", label: "Список" },
  { id: "graph", href: "/people/graph", label: "Граф" },
  { id: "tree", href: "/people/tree", label: "Дерево" },
] as const;

/** Switches between the list, the graph and the family tree of people. */
export function PeopleTabs({ current }: { current: (typeof TABS)[number]["id"] }) {
  return (
    <nav aria-label="Вид" className="flex gap-1 rounded-xl bg-neutral-100 p-1 text-sm">
      {TABS.map((t) => (
        <Link
          key={t.id}
          href={t.href}
          aria-current={t.id === current ? "page" : undefined}
          className={`flex-1 rounded-lg px-3 py-2 text-center ${t.id === current ? "bg-white font-medium shadow-sm" : "text-neutral-600"}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
