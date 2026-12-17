import { getTopic, listFacts, listTopicBacklinks, listTopicSources, listTopics } from "@recall/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { hostOf, shortDate } from "../../ideas/thought-view";
import { Facts } from "../facts";
import { KIND_BADGE, stripHistory } from "../page-kind";
import { TopicBody } from "../topic-body";
import { breadcrumbs, sourcesLabel } from "../topic-tree";

export const metadata = { title: "Страница · Recall" };

export default async function TopicPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const { db } = getDb();
  const [topic, sources, backlinks, all, facts] = await Promise.all([
    getTopic(db, user.id, id.data),
    listTopicSources(db, user.id, id.data),
    listTopicBacklinks(db, user.id, id.data),
    listTopics(db, user.id),
    listFacts(db, user.id, id.data),
  ]);
  if (!topic) notFound();
  // With facts on file the site shows «Сейчас»/«История» itself, so the text's own copy of
  // the history is dropped; older pages keep the text as written.
  const hasFacts = facts.current.length + facts.history.length > 0;
  const body = hasFacts ? stripHistory(topic.body) : topic.body;
  const badge = KIND_BADGE[topic.kind];
  const pages = new Map(all.map((t) => [t.title.toLowerCase(), t.id]));
  const trail = breadcrumbs(all, topic.id);
  const children = all.filter((t) => t.parentId === topic.id);
  // Subpages and the parent are shown elsewhere on the page; don't list them twice.
  const childIds = new Set(children.map((c) => c.id));
  const mentions = backlinks.filter((b) => !childIds.has(b.id) && b.id !== topic.parentId);

  return (
    <article className="flex flex-col gap-6 [overflow-wrap:anywhere]">
      <nav aria-label="Путь" className="flex flex-wrap items-center gap-1 text-sm text-neutral-500">
        <Link href="/topics" className="hover:text-neutral-900">
          Темы
        </Link>
        {trail.map((t) => (
          <span key={t.id} className="flex items-center gap-1">
            <span aria-hidden>/</span>
            <Link href={`/topics/${t.id}`} className="hover:text-neutral-900">
              {t.title}
            </Link>
          </span>
        ))}
      </nav>

      <header>
        {badge && (
          <p className="mb-1 text-xs font-medium tracking-wide text-amber-800 uppercase">
            {topic.kind === "person" && topic.personId ? (
              <Link href={`/people/${topic.personId}`} className="hover:underline">
                {badge} · карточка
              </Link>
            ) : (
              badge
            )}
          </p>
        )}
        <h1 className="text-2xl leading-snug font-semibold text-neutral-900">{topic.title}</h1>
        {topic.summary && <p className="mt-2 text-neutral-600">{topic.summary}</p>}
        <p className="mt-2 text-xs text-neutral-500">
          {sourcesLabel(sources.length)} · обновлено {shortDate(topic.writtenAt, user.timezone)}
        </p>
      </header>

      {body ? (
        <TopicBody body={body} pages={pages} />
      ) : (
        <p className="text-neutral-500">Страница пока пустая.</p>
      )}

      <Facts current={facts.current} history={facts.history} timezone={user.timezone} />

      {children.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-medium text-neutral-500">Подтемы</h2>
          <ul className="flex flex-col gap-2">
            {children.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/topics/${c.id}`}
                  className="block rounded-xl border border-neutral-200 bg-white px-4 py-3 hover:border-neutral-300"
                >
                  <span className="font-medium">{c.title}</span>
                  {c.summary && <span className="block text-sm text-neutral-600">{c.summary}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {mentions.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-medium text-neutral-500">Ссылаются сюда</h2>
          <ul className="flex flex-wrap gap-2">
            {mentions.map((b) => (
              <li key={b.id}>
                <Link
                  href={`/topics/${b.id}`}
                  className="inline-block rounded-full bg-neutral-100 px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-200"
                >
                  {b.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {sources.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-medium text-neutral-500">Источники</h2>
          <ol className="flex flex-col gap-2">
            {sources.map((s) => {
              const host = hostOf(s.source.url);
              return (
                <li
                  key={s.ref}
                  id={`src-${s.ref}`}
                  className="flex scroll-mt-20 gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 target:border-amber-400 target:bg-amber-50"
                >
                  <span className="w-6 shrink-0 text-sm text-neutral-400 tabular-nums">
                    {s.ref}
                  </span>
                  <span className="min-w-0 flex-1">
                    <Link href={`/ideas/${s.thoughtId}`} className="font-medium hover:underline">
                      {s.title}
                    </Link>
                    <Link
                      href={`/items/${s.itemId}`}
                      className="block text-xs text-neutral-500 hover:text-neutral-900"
                    >
                      {s.source.title ?? host ?? "Запись"}
                      {host && s.source.title ? ` · ${host}` : ""}
                    </Link>
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </article>
  );
}
