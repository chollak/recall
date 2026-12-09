"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { isActive, NAV, type NavIcon } from "./nav";

const ICON_PATHS: Record<NavIcon, string> = {
  today:
    "M12 3v2m0 14v2M5.6 5.6l1.4 1.4m10 10 1.4 1.4M3 12h2m14 0h2M5.6 18.4 7 17m10-10 1.4-1.4M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  library: "M4 4h5v16H4zM10 4h5v16h-5zM16 5l4 1-3 14-4-1",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm9 2-4.35-4.35",
  ideas:
    "M9 18h6m-5 3h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.9V16h5v-.2c0-.8.4-1.5 1-1.9A6 6 0 0 0 12 3z",
  people:
    "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 10a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7.5M22 21a7 7 0 0 0-4-6.3",
};

function Icon({ name }: { name: NavIcon }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      className="size-6 shrink-0 fill-none stroke-current md:size-5"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

/**
 * The one navigation of the app: a bottom tab bar on phones (under the thumb),
 * a left sidebar from `md` up. Rendered once so each section is one link.
 */
/** `waiting` = new thoughts to decide on; shown as a badge on «Сегодня». */
export function AppNav({ waiting }: { waiting: number }) {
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
  return (
    <nav
      aria-label="Разделы"
      className="fixed inset-x-0 bottom-0 z-20 border-t border-neutral-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:inset-y-0 md:left-0 md:right-auto md:w-56 md:border-t-0 md:border-r md:bg-white md:pb-0"
    >
      <Link href="/" className="hidden px-5 pt-6 pb-4 text-lg font-semibold md:block">
        Recall
      </Link>
      <ul className="grid grid-cols-5 md:flex md:flex-col md:gap-1 md:px-3">
        {NAV.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex flex-col items-center gap-0.5 py-2 text-[11px] md:flex-row md:gap-3 md:rounded-lg md:px-3 md:py-2 md:text-sm ${
                  active
                    ? "font-semibold text-neutral-900 md:bg-neutral-100"
                    : "text-neutral-500 hover:text-neutral-900 md:hover:bg-neutral-50"
                }`}
              >
                <span className="relative">
                  <Icon name={item.icon} />
                  {item.icon === "today" && waiting > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-4 rounded-full bg-amber-500 px-1 text-center text-[10px] leading-4 font-semibold text-white md:hidden">
                      {waiting > 99 ? "99+" : waiting}
                    </span>
                  )}
                </span>
                <span className="md:flex-1">{item.label}</span>
                {item.icon === "today" && waiting > 0 && (
                  <span className="hidden rounded-full bg-amber-100 px-2 text-xs font-medium text-amber-900 md:inline">
                    {waiting}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
