import { listTopics, topicLintStats } from "@recall/db";
import Link from "next/link";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { IdeasTabs } from "../ideas/ideas-tabs";
import { shortDate } from "../ideas/thought-view";
import { type PageHealth, pageHealth, STALE_DAYS } from "./health";
import { groupByKind, KIND_SECTIONS } from "./page-kind";
import { buildTopicTree, sourcesLabel, type TopicNode } from "./topic-tree";

export const metadata = { title: "Темы · Recall" };

type Entry = Awaited<ReturnType<typeof listTopics>>[number];

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

export default async function TopicsPage() {
  const user = await requireUser();
  const { db } = getDb();
  const now = new Date();
  const [list, lint] = await Promise.all([
    listTopics(db, user.id),
    topicLintStats(
      db,
      user.id,
      { from: new Date(now.getTime() - WEEK_MS), to: now },
      { staleBefore: new Date(now.getTime() - STALE_DAYS * DAY_MS), limit: 1000 },
    ),
  ]);
  const health = pageHealth(lint, list.length);
  const tree = buildTopicTree(list);
  const groups = groupByKind(tree);
  // Only label sections once there is more than one kind; a list of topics alone needs no title.
  const titled = groups.size > 1;

  return (
    <div className="flex flex-col gap-5">
      <IdeasTabs current="topics" />
      <div>
        <h1 className="text-2xl font-semibold text-neutral-900">Темы</h1>
        <p className="mt-1 text-sm text-neutral-500">
          Страницы о темах, людях и проектах. ИИ дописывает их ночью из ваших мыслей, у каждого
          факта есть дата и источник, а старое уходит в «Историю».
        </p>
      </div>

      {tree.length > 0 && (
        <a
          href="/api/export/topics"
          download
          className="self-start rounded-xl border border-neutral-300 bg-white px-4 py-2.5 text-sm text-neutral-700 hover:bg-neutral-100"
        >
          Скачать для Obsidian (.zip)
        </a>
      )}

      {list.length > 0 && <HealthCard health={health} />}

      {tree.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-neutral-300 p-8 text-center text-neutral-600">
          Тем пока нет. Они появятся сами, когда из записей выделятся первые мысли. Старые записи
          разбираются в фоне, по несколько в минуту.
        </div>
      ) : (
        KIND_SECTIONS.map(({ kind, title }) => {
          const nodes = groups.get(kind);
          if (!nodes) return null;
          return (
            <section key={kind} className="flex flex-col gap-3">
              {titled && <h2 className="text-base font-semibold text-neutral-900">{title}</h2>}
              <ul className="flex flex-col gap-3">
                {nodes.map((node) => (
                  <TopicCard key={node.id} node={node} timezone={user.timezone} />
                ))}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}

function TopicCard({ node, timezone }: { node: TopicNode<Entry>; timezone: string }) {
  return (
    <li className="rounded-2xl border border-neutral-200 bg-white">
      <Link href={`/topics/${node.id}`} className="block px-4 py-3 hover:bg-neutral-50">
        <span className="block font-medium text-neutral-900">{node.title}</span>
        {node.summary && (
          <span className="mt-0.5 block text-sm text-neutral-600">{node.summary}</span>
        )}
        <span className="mt-1 block text-xs text-neutral-500">
          {sourcesLabel(node.sourceCount)} · обновлено {shortDate(node.writtenAt, timezone)}
        </span>
      </Link>
      {node.children.length > 0 && (
        <ul className="border-t border-neutral-100 px-2 py-1">
          {flatten(node.children).map(({ node: child, depth }) => (
            <li key={child.id}>
              <Link
                href={`/topics/${child.id}`}
                style={{ paddingLeft: `${0.5 + depth}rem` }}
                className="flex items-baseline gap-2 rounded-lg py-2 pr-2 text-sm text-neutral-700 hover:bg-neutral-50"
              >
                <span aria-hidden className="text-neutral-400">
                  └
                </span>
                <span className="min-w-0 flex-1">{child.title}</span>
                <span className="shrink-0 text-xs text-neutral-400">{child.sourceCount}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function flatten<T extends Entry>(
  nodes: TopicNode<T>[],
  depth = 0,
): { node: TopicNode<T>; depth: number }[] {
  return nodes.flatMap((n) => [{ node: n, depth }, ...flatten(n.children, depth + 1)]);
}

/** How tidy the pages are, and the few pages worth a look. */
function HealthCard({ health }: { health: PageHealth }) {
  if (health.checks.length === 0) {
    return (
      <p className="rounded-2xl border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-600">
        Порядок в страницах: <span className="font-semibold text-neutral-900">100%</span>. Проверять
        нечего.
      </p>
    );
  }
  return (
    <details className="group rounded-2xl border border-neutral-200 bg-white">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3">
        <span className="text-2xl font-semibold text-neutral-900 tabular-nums">
          {health.score}%
        </span>
        <span className="min-w-0 flex-1 text-sm text-neutral-600">
          порядок в страницах. Что стоит проверить
        </span>
        <span aria-hidden className="text-neutral-400 transition-transform group-open:rotate-90">
          ›
        </span>
      </summary>
      <div className="flex flex-col gap-4 border-t border-neutral-100 px-4 py-3">
        {health.checks.map((c) => (
          <section key={c.title}>
            <h2 className="text-sm font-medium text-neutral-900">{c.title}</h2>
            <p className="text-xs text-neutral-500">{c.hint}</p>
            <ul className="mt-1.5 flex flex-wrap gap-2">
              {c.pages.map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/topics/${p.id}`}
                    className="inline-block rounded-full bg-neutral-100 px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-200"
                  >
                    {p.title}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </details>
  );
}
