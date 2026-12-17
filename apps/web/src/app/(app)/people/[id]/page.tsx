import {
  findIntroPath,
  getPerson,
  getPersonTopic,
  listConnections,
  listFacts,
  listItemsForPerson,
  listPeople,
} from "@recall/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { Icon } from "../../icons";
import { factDate } from "../../topics/page-kind";
import { editPerson, removePerson } from "../actions";
import { introRequestLink } from "../filter";
import { PersonManage } from "../person-forms";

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
  const [connections, mentions, path, everyone, page] = await Promise.all([
    listConnections(db, user.id, person.id),
    listItemsForPerson(db, user.id, person.id, 50),
    person.knownDirectly ? null : findIntroPath(db, user.id, person.id),
    listPeople(db, user.id),
    getPersonTopic(db, user.id, person.id),
  ]);
  const facts = page ? (await listFacts(db, user.id, page.id)).current : [];
  const via = path?.[0];

  return (
    <article className="flex flex-col gap-4 [overflow-wrap:anywhere]">
      <a
        href="/people"
        className="flex items-center gap-1.5 self-start text-sm text-neutral-500 hover:text-neutral-900"
      >
        <Icon name="arrowLeft" />
        Люди
      </a>
      <header>
        <h1 className="text-2xl font-semibold text-neutral-900">{person.name}</h1>
        <p className="text-sm text-neutral-500">
          {person.knownDirectly ? "знакомы лично" : "через знакомых"}
          {person.aliases.length > 0 && ` · ещё зовут: ${person.aliases.join(", ")}`}
        </p>
        {person.notes && <p className="mt-2">{person.notes}</p>}
        {person.howMet && (
          <p className="mt-1 text-sm text-neutral-600">Как познакомились: {person.howMet}</p>
        )}
      </header>

      {page && (
        <section className="rounded-2xl border border-neutral-200 bg-white p-4">
          <h2 className="text-base font-semibold text-neutral-900">Сейчас</h2>
          {facts.length > 0 ? (
            <ul className="mt-2 flex flex-col gap-1.5">
              {facts.slice(0, 5).map((f) => (
                <li key={f.id} className="flex gap-3">
                  <span className="w-16 shrink-0 text-xs leading-6 text-neutral-500">
                    {factDate(f.observedAt, user.timezone)}
                  </span>
                  <span className="min-w-0 flex-1">{f.statement}</span>
                </li>
              ))}
            </ul>
          ) : (
            page.summary && <p className="mt-1 text-neutral-700">{page.summary}</p>
          )}
          <Link
            href={`/topics/${page.id}`}
            className="mt-3 inline-block text-sm text-neutral-500 hover:text-neutral-900"
          >
            Вся страница и история →
          </Link>
        </section>
      )}

      {!person.knownDirectly && (
        <section className="rounded-xl border border-neutral-200 bg-white p-4">
          <h2 className="mb-3 text-sm font-medium text-neutral-500">Как выйти на {person.name}</h2>
          {path && via ? (
            <>
              <ol className="flex flex-col">
                <li className="text-sm text-neutral-500">Вы</li>
                {path.map((step, i) => (
                  <li key={step.personId} className="flex flex-col">
                    <span className="ml-2 border-l-2 border-neutral-200 py-1 pl-3 text-xs text-neutral-500">
                      {i === 0 ? "знакомы лично" : (step.relation ?? "знакомы")}
                    </span>
                    <a
                      href={`/people/${step.personId}`}
                      className={`self-start rounded-full border px-3 py-1 text-sm hover:bg-neutral-100 ${
                        step.personId === person.id
                          ? "border-blue-300 bg-blue-50 font-medium"
                          : "border-neutral-300"
                      }`}
                    >
                      {step.name}
                    </a>
                  </li>
                ))}
              </ol>
              <a
                href={introRequestLink(via.name, person.name)}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-4 block rounded-lg border border-blue-300 bg-blue-50 px-4 py-2 text-center text-sm font-medium text-blue-900 hover:bg-blue-100"
              >
                Попросить {via.name} познакомить
              </a>
            </>
          ) : (
            <p className="text-sm text-neutral-500">
              Пока нет цепочки знакомых (до 3 рукопожатий). Укажите ниже, с кем знаком этот человек.
            </p>
          )}
        </section>
      )}

      <section>
        <h2 className="mb-1 text-sm font-medium text-neutral-500">Знакомые</h2>
        {connections.length === 0 ? (
          <p className="text-sm text-neutral-500">Пока никого. Связать можно в «Изменить».</p>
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
        <div className="mt-4">
          <PersonManage person={person} everyone={everyone} />
        </div>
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
