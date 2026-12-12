import Link from "next/link";

const TABS = [
  { id: "thoughts", href: "/ideas", label: "Мысли" },
  { id: "topics", href: "/topics", label: "Темы" },
] as const;

/** Switches between single thoughts and topic pages, both inside «Идеи». */
export function IdeasTabs({ current }: { current: (typeof TABS)[number]["id"] }) {
  return (
    <nav aria-label="Вид" className="flex gap-1 rounded-xl bg-neutral-100 p-1 text-sm">
      {TABS.map((t) => (
        <Link
          key={t.id}
          href={t.href}
          aria-current={t.id === current ? "page" : undefined}
          className={`flex-1 rounded-lg px-3 py-2 text-center ${t.id === current ? "bg-white font-medium text-neutral-900 shadow-sm" : "text-neutral-600 hover:text-neutral-900"}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
