import { findIntroPath, getPerson, listConnections, listItemsForPerson } from "@recall/db";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { editPerson, removePerson } from "../actions";

export const metadata = { title: "Человек · Recall" };

const input = "rounded-md border border-neutral-300 px-2 py-1";
const button =
  "rounded-md border border-neutral-300 px-2 py-1 text-neutral-700 hover:bg-neutral-100";

export default async function PersonPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const { db } = getDb();
  const person = await getPerson(db, user.id, id.data);
  if (!person) notFound();
  const [connections, mentions, path] = await Promise.all([
    listConnections(db, user.id, person.id),
    listItemsForPerson(db, user.id, person.id, 50),
    person.knownDirectly ? null : findIntroPath(db, user.id, person.id),
  ]);

  return (
    <article className="flex flex-col gap-4 [overflow-wrap:anywhere]">
      <a href="/people" className="text-sm text-neutral-500 hover:text-black">
        ← Люди
      </a>
      <header>
        <h1 className="text-xl font-semibold">{person.name}</h1>
        <p className="text-sm text-neutral-500">
          {person.knownDirectly ? "знакомы лично" : "через знакомых"}
          {person.aliases.length > 0 && ` · ещё зовут: ${person.aliases.join(", ")}`}
        </p>
        {person.notes && <p className="mt-2">{person.notes}</p>}
        {person.howMet && (
          <p className="mt-1 text-sm text-neutral-600">Как познакомились: {person.howMet}</p>
        )}
      </header>

      {!person.knownDirectly && (
        <p className="text-sm">
          <span className="text-neutral-500">Как выйти: </span>
          {path
            ? path.map((step, i) => (i === 0 ? `вы знаете ${step.name}` : ` → ${step.name}`))
            : "пока нет цепочки знакомых (до 3 рукопожатий)"}
        </p>
      )}

      <section>
        <h2 className="mb-1 text-sm font-medium text-neutral-500">Знакомые</h2>
        {connections.length === 0 ? (
          <p className="text-sm text-neutral-500">Пока никого. Связать можно на странице «Люди».</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {connections.map((c) => (
              <li key={c.id}>
                <a href={`/people/${c.id}`} className="hover:underline">
                  {c.name}
                </a>
                {c.relation && <span className="text-neutral-500"> · {c.relation}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-1 text-sm font-medium text-neutral-500">Упоминается в записях</h2>
        {mentions.length === 0 ? (
          <p className="text-sm text-neutral-500">Нет записей.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {mentions.map((m) => (
              <li key={m.id}>
                <a href={`/items/${m.id}`} className="hover:underline">
                  {m.title ?? m.sourceUrl ?? "запись"}
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      <details className="text-sm">
        <summary className="cursor-pointer text-neutral-500">Изменить</summary>
        <form action={editPerson} className="mt-2 flex flex-col gap-2">
          <input type="hidden" name="personId" value={person.id} />
          <input
            name="name"
            required
            maxLength={100}
            defaultValue={person.name}
            aria-label="Имя"
            className={input}
          />
          <textarea
            name="notes"
            maxLength={500}
            defaultValue={person.notes ?? ""}
            placeholder="Кто это, чем занимается"
            aria-label="Заметки"
            className={input}
          />
          <input
            name="howMet"
            maxLength={300}
            defaultValue={person.howMet ?? ""}
            placeholder="Как познакомились"
            aria-label="Как познакомились"
            className={input}
          />
          <button type="submit" className={`${button} self-start`}>
            Сохранить
          </button>
        </form>
      </details>

      <details className="text-sm">
        <summary className="cursor-pointer text-red-600">Удалить человека</summary>
        <form action={removePerson} className="mt-2 flex items-center gap-2">
          <input type="hidden" name="personId" value={person.id} />
          <span className="text-neutral-600">Карточка и связи удалятся, записи останутся.</span>
          <button type="submit" className="rounded-md bg-red-600 px-2 py-1 text-white">
            Удалить
          </button>
        </form>
      </details>
    </article>
  );
}
