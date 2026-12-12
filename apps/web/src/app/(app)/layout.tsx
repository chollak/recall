import { countThoughts } from "@recall/db";
import Link from "next/link";
import type { ReactNode } from "react";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { AppNav } from "./app-nav";
import { Icon } from "./icons";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const { proposed } = await countThoughts(getDb().db, user.id);
  return (
    <div className="min-h-dvh md:pl-56">
      <a
        href="#main"
        className="sr-only z-30 rounded-lg bg-neutral-900 px-3 py-2 text-white focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        К содержимому
      </a>
      <AppNav waiting={proposed} userName={user.displayName ?? "Вы"} />
      {/* Phones only: the sidebar carries the name and settings from `md` up. */}
      <header className="sticky top-0 z-10 border-b border-neutral-200 bg-neutral-50/95 pt-[env(safe-area-inset-top)] backdrop-blur md:hidden">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4">
          <Link href="/" className="py-3 text-lg font-semibold">
            Recall
          </Link>
          <Link
            href="/import"
            aria-label="Настройки"
            className="-mr-2 flex size-11 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900"
          >
            <Icon name="settings" className="size-5" />
          </Link>
        </div>
      </header>
      <main
        id="main"
        className="mx-auto min-w-0 max-w-2xl px-4 pt-5 pb-28 sm:px-6 md:pt-10 md:pb-12"
      >
        {children}
      </main>
    </div>
  );
}
