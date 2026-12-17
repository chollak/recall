import type { TopicFact } from "@recall/db";
import Link from "next/link";
import { factDate } from "./page-kind";

function sourceHref(f: TopicFact): string | null {
  if (f.thoughtId) return `/ideas/${f.thoughtId}`;
  if (f.itemId) return `/items/${f.itemId}`;
  return null;
}

function Fact({ fact, when }: { fact: TopicFact; when: string }) {
  const href = sourceHref(fact);
  return (
    <li className="flex gap-3 py-2.5">
      <span className="w-24 shrink-0 text-xs leading-6 text-neutral-500 tabular-nums">{when}</span>
      <span className="min-w-0 flex-1">
        {fact.statement}
        {href && (
          <Link href={href} className="ml-1.5 text-xs text-neutral-500 hover:text-neutral-900">
            источник
          </Link>
        )}
      </span>
    </li>
  );
}

/**
 * The dated facts of a page: what holds now and what used to be true. Facts are written by
 * the nightly assembly in the Go program and never edited, only replaced.
 */
export function Facts({
  current,
  history,
  timezone,
}: {
  current: TopicFact[];
  history: TopicFact[];
  timezone: string;
}) {
  return (
    <>
      {current.length > 0 && (
        <section>
          <h2 className="text-base font-semibold text-neutral-900">Сейчас</h2>
          <p className="text-sm text-neutral-500">Что известно на сегодня, с датой и источником.</p>
          <ul className="mt-2 divide-y divide-neutral-100 rounded-2xl border border-neutral-200 bg-white px-4">
            {current.map((f) => (
              <Fact key={f.id} fact={f} when={`с ${factDate(f.observedAt, timezone)}`} />
            ))}
          </ul>
        </section>
      )}
      {history.length > 0 && (
        <section>
          <h2 className="text-base font-semibold text-neutral-900">История</h2>
          <p className="text-sm text-neutral-500">Что было правдой раньше и когда поменялось.</p>
          <ul className="mt-2 divide-y divide-neutral-100 px-4 text-neutral-600">
            {history.map((f) => (
              <Fact
                key={f.id}
                fact={f}
                when={`${factDate(f.observedAt, timezone)} – ${f.supersededAt ? factDate(f.supersededAt, timezone) : "…"}`}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
