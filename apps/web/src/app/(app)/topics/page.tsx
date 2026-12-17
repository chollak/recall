import { listTopics } from "@recall/db";
import Link from "next/link";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { IdeasTabs } from "../ideas/ideas-tabs";
import { shortDate } from "../ideas/thought-view";
import { groupByKind, KIND_SECTIONS } from "./page-kind";
import { buildTopicTree, sourcesLabel, type TopicNode } from "./topic-tree";

export const metadata = { title: "Темы · Recall" };

type Entry = Awaited<ReturnType<typeof listTopics>>[number];

export default async function TopicsPage() {
  const user = await requireUser();
  const list = await listTopics(getDb().db, user.id);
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
