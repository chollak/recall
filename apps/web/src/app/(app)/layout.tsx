import Link from "next/link";
import type { ReactNode } from "react";
import { requireUser } from "@/server/session";

export const dynamic = "force-dynamic";

const NAV = [
  { href: "/", label: "Лента" },
  { href: "/search", label: "Поиск" },
  { href: "/people", label: "Люди" },
  { href: "/chat", label: "Чат" },
  { href: "/import", label: "Импорт" },
];

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col">
      <header className="flex items-center gap-6 border-b border-neutral-200 px-6 py-4">
        <Link href="/" className="text-lg font-semibold">
          Recall
        </Link>
        <nav className="flex gap-4 text-sm">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className="text-neutral-600 hover:text-black">
              {item.label}
            </Link>
          ))}
        </nav>
        <form action="/api/auth/logout" method="post" className="ml-auto flex items-center gap-3">
          <span className="text-sm text-neutral-500">{user.displayName ?? "Вы"}</span>
          <button type="submit" className="text-sm text-neutral-500 underline">
            Выйти
          </button>
        </form>
      </header>
      <main className="flex-1 px-6 py-8">{children}</main>
    </div>
  );
}
