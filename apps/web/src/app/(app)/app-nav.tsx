"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { Icon } from "./icons";
import { isActive, NAV } from "./nav";

/**
 * The one navigation of the app: a bottom tab bar on phones (under the thumb),
 * a left sidebar from `md` up with settings at its foot. Rendered once so each section is one link.
 * `waiting` = new thoughts to decide on; shown as a badge on «Сегодня».
 */
export function AppNav({ waiting, userName }: { waiting: number; userName: string }) {
  const pathname = usePathname();
  const router = useRouter();
  // Cmd+K / Ctrl+K opens «Спросить» from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        router.push("/search");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);
  const settingsActive = pathname === "/import";
  return (
    <nav
      aria-label="Разделы"
      className="fixed inset-x-0 bottom-0 z-20 border-t border-neutral-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:inset-y-0 md:left-0 md:right-auto md:flex md:w-56 md:flex-col md:border-t-0 md:border-r md:bg-white md:pb-0"
    >
      <Link href="/" className="hidden px-5 pt-6 pb-4 text-lg font-semibold md:block">
        Recall
      </Link>
      <ul className="grid grid-cols-5 md:flex md:flex-col md:gap-0.5 md:px-3">
        {NAV.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs transition-colors md:min-h-0 md:flex-row md:justify-start md:gap-3 md:rounded-lg md:px-3 md:py-2 md:text-sm ${
                  active
                    ? "font-semibold text-neutral-900 md:bg-neutral-100"
                    : "text-neutral-500 hover:text-neutral-900 md:hover:bg-neutral-50"
                }`}
              >
                <span className="relative">
                  <Icon
                    name={item.icon}
                    className="size-6 md:size-5"
                    strokeWidth={active ? 2.1 : 1.75}
                  />
                  {item.icon === "today" && waiting > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-4 rounded-full bg-amber-600 px-1 text-center text-[10px] leading-4 font-semibold text-white tabular-nums md:hidden">
                      {waiting > 99 ? "99+" : waiting}
                      <span className="sr-only"> новых мыслей</span>
                    </span>
                  )}
                </span>
                <span className="md:flex-1">{item.label}</span>
                {item.icon === "today" && waiting > 0 && (
                  <span className="hidden rounded-full bg-amber-100 px-2 text-xs font-medium text-amber-900 tabular-nums md:inline">
                    {waiting}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
      <Link
        href="/import"
        aria-current={settingsActive ? "page" : undefined}
        className={`mx-3 mt-auto mb-4 hidden items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors md:flex ${
          settingsActive
            ? "bg-neutral-100 font-semibold text-neutral-900"
            : "text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900"
        }`}
      >
        <Icon name="settings" className="size-5" />
        <span className="min-w-0 flex-1 truncate">Настройки</span>
        <span className="max-w-20 truncate text-xs text-neutral-400">{userName}</span>
      </Link>
    </nav>
  );
}
