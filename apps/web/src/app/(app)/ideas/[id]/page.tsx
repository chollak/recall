import { getThought, listLinkedThoughts, listTopicsOfThought } from "@recall/db";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { Icon } from "../../icons";
import { decide, rewordThought, saveTake } from "../actions";
import { hostOf, RELATION_LABEL, shortDate } from "../thought-view";

export const metadata = { title: "Мысль · Recall" };

const button =
  "rounded-xl border border-neutral-300 bg-white px-4 py-2.5 text-sm text-neutral-700 transition-colors hover:bg-neutral-100";
const field =
  "w-full rounded-xl border border-neutral-300 bg-neutral-50 p-3 text-base focus:border-neutral-500";

export default async function ThoughtPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const { db } = getDb();
  const [thought, linked, topics] = await Promise.all([
    getThought(db, user.id, id.data),
    listLinkedThoughts(db, user.id, id.data),
    listTopicsOfThought(db, user.id, id.data),
  ]);
  if (!thought) notFound();
  const host = hostOf(thought.source.url);

  return (
    <article className="flex flex-col gap-6 [overflow-wrap:anywhere]">
      <a
        href="/ideas"
        className="flex items-center gap-1.5 self-start text-sm text-neutral-500 hover:text-neutral-900"
      >
        <Icon name="arrowLeft" />
        Все идеи
      </a>

      <header>
        {thought.status !== "kept" && (
          <p className="mb-2 inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-900">
            {thought.status === "proposed" ? "Ждёт вашего решения" : "Пропущена"}
          </p>
        )}
        <h1 className="text-2xl leading-snug font-semibold text-neutral-900">{thought.title}</h1>
        <p className="mt-3 text-[17px] leading-relaxed text-neutral-700">{thought.body}</p>
        {thought.quote && (
          <blockquote className="mt-4 border-l-2 border-amber-300 pl-3 text-neutral-500 italic">
            {thought.quote}
          </blockquote>
        )}
      </header>

      <section className="rounded-2xl bg-amber-50 p-4">
        <h2 className="flex items-center gap-1.5 text-sm font-medium text-amber-900">
          <Icon name="chat" />
          <label htmlFor="take">Моё мнение</label>
        </h2>
        <form action={saveTake} className="mt-2 flex flex-col gap-2">
          <input type="hidden" name="thoughtId" value={thought.id} />
          <textarea
            id="take"
            name="take"
            rows={3}
            defaultValue={thought.userTake ?? ""}
            placeholder="Согласны? Где это пригодится? Что было у вас?"
            autoComplete="off"
            className={field}
          />
          <button type="submit" className={`${button} self-start`}>
            Сохранить
          </button>
        </form>
      </section>

      {linked.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-medium text-neutral-500">Связанные мысли</h2>
          <ul className="flex flex-col gap-2">
            {linked.map((l) => (
              <li key={l.id}>
                <a
                  href={`/ideas/${l.id}`}
                  className="flex items-baseline gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 hover:border-neutral-300"
                >
                  <span className="shrink-0 rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-600">
                    {RELATION_LABEL[l.relation]}
                  </span>
                  <span className="min-w-0 flex-1">{l.title}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {topics.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-medium text-neutral-500">В темах</h2>
          <ul className="flex flex-wrap gap-2">
            {topics.map((t) => (
              <li key={t.id}>
                <a
                  href={`/topics/${t.id}`}
                  className="inline-block rounded-full bg-neutral-100 px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-200"
                >
                  {t.title}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="mb-2 text-sm font-medium text-neutral-500">Откуда</h2>
        <a
          href={`/items/${thought.itemId}`}
          className="block rounded-xl border border-neutral-200 bg-white px-4 py-3 hover:border-neutral-300"
        >
          <span className="font-medium">{thought.source.title ?? host ?? "Запись"}</span>
          <span className="block text-xs text-neutral-500">
            {host ? `${host} · ` : ""}
            {shortDate(thought.createdAt, user.timezone)}
          </span>
        </a>
      </section>

      <details className="rounded-xl border border-neutral-200 bg-white p-4">
        <summary className="cursor-pointer text-sm text-neutral-600">
          Исправить формулировку
        </summary>
        <form action={rewordThought} className="mt-3 flex flex-col gap-2">
          <input type="hidden" name="thoughtId" value={thought.id} />
          <input
            name="title"
            defaultValue={thought.title}
            required
            maxLength={200}
            className={field}
          />
          <textarea name="body" defaultValue={thought.body} required rows={4} className={field} />
          <button type="submit" className={`${button} self-start`}>
            Сохранить
          </button>
        </form>
      </details>

      <form action={decide} className="flex flex-wrap gap-2">
        <input type="hidden" name="thoughtId" value={thought.id} />
        {thought.status !== "kept" && (
          <button
            type="submit"
            name="decision"
            value="kept"
            className={`${button} flex items-center gap-1.5`}
          >
            <Icon name="check" />
            Взять в мои идеи
          </button>
        )}
        {thought.status !== "dismissed" && (
          <button type="submit" name="decision" value="dismissed" className={button}>
            Убрать из идей
          </button>
        )}
      </form>
    </article>
  );
}
