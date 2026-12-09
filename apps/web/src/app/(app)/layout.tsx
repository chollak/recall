import { countThoughts } from "@recall/db";
import Link from "next/link";
import type { ReactNode } from "react";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { AppNav } from "./app-nav";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const { proposed } = await countThoughts(getDb().db, user.id);
  return (
    <div className="min-h-dvh md:pl-56">
      <AppNav waiting={proposed} />
      <header className="sticky top-0 z-10 border-b border-neutral-200 bg-neutral-50/95 backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center gap-4 px-4 py-3 sm:px-6">
          <Link href="/" className="text-lg font-semibold md:hidden">
            Recall
          </Link>
          <form
            action="/api/auth/logout"
            method="post"
            className="ml-auto flex items-center gap-3 text-sm text-neutral-500"
          >
            <span className="hidden sm:inline">{user.displayName ?? "Вы"}</span>
            <Link href="/import" className="hover:text-black">
              Настройки
            </Link>
            <button type="submit" className="hover:text-black">
              Выйти
            </button>
          </form>
        </div>
      </header>
      <main className="mx-auto min-w-0 max-w-2xl px-4 pt-5 pb-24 sm:px-6 md:pt-8 md:pb-10">
        {children}
      </main>
    </div>
  );
}
