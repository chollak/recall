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
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-neutral-200 px-4 py-3 sm:px-6 sm:py-4">
        <Link href="/" className="text-lg font-semibold">
          Recall
        </Link>
        <nav className="order-last -mx-1 flex w-full gap-4 overflow-x-auto px-1 text-sm sm:order-none sm:w-auto">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className="text-neutral-600 hover:text-black">
              {item.label}
            </Link>
          ))}
        </nav>
        <form action="/api/auth/logout" method="post" className="ml-auto flex items-center gap-3">
          <span className="hidden text-sm text-neutral-500 sm:inline">
            {user.displayName ?? "Вы"}
          </span>
          <button type="submit" className="text-sm text-neutral-500 underline">
            Выйти
          </button>
        </form>
      </header>
      <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-8">{children}</main>
    </div>
  );
}
