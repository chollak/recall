import { findIntroPath, listItemsForPerson, listPeople } from "@recall/db";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { addPerson, connect, merge, toggleKnown } from "./actions";

export const metadata = { title: "Люди · Recall" };

export default async function PeoplePage() {
  const user = await requireUser();
  const { db } = getDb();
  const everyone = await listPeople(db, user.id);
  if (everyone.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <AddPerson />
        <div className="rounded-xl border border-dashed border-neutral-300 p-8 text-center">
          <h1 className="text-xl font-semibold">Здесь появятся люди</h1>
          <p className="mt-2 text-neutral-600">
            Пишите боту о встречах и знакомствах, и здесь появятся карточки людей.
          </p>
        </div>
      </div>
    );
  }
  const cards = await Promise.all(
    everyone.map(async (person) => ({
      person,
      path: person.knownDirectly ? null : await findIntroPath(db, user.id, person.id),
      mentions: await listItemsForPerson(db, user.id, person.id, 3),
    })),
  );

  return (
    <div className="flex flex-col gap-4">
      <AddPerson />
      <ul className="flex flex-col gap-3">
        {cards.map(({ person, path, mentions }) => (
          <li key={person.id} className="rounded-xl border border-neutral-200 bg-white p-4">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-medium">
                <a href={`/people/${person.id}`} className="hover:underline">
                  {person.name}
                </a>
              </h2>
              <span className="text-xs text-neutral-500">
                {person.knownDirectly ? "знакомы лично" : "через знакомых"}
              </span>
            </div>
            {person.notes && <p className="mt-1 text-sm text-neutral-600">{person.notes}</p>}
            {person.howMet && (
              <p className="mt-1 text-xs text-neutral-500">Как познакомились: {person.howMet}</p>
            )}
            {!person.knownDirectly && (
              <p className="mt-2 text-sm">
                <span className="text-neutral-500">Как выйти: </span>
                {path ? (
                  path.map((step, i) => (
                    <span key={step.personId}>
                      {i > 0 && (
                        <span className="text-neutral-400">
                          {" → "}
                          {step.relation ? `(${step.relation}) ` : ""}
                        </span>
                      )}
                      {i === 0 ? `вы знаете ${step.name}` : step.name}
                    </span>
                  ))
                ) : (
                  <span className="text-neutral-500">
                    пока нет цепочки знакомых (до 3 рукопожатий)
                  </span>
                )}
              </p>
            )}
            {person.tags.filter((t) => t !== "демо").length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {person.tags
                  .filter((t) => t !== "демо")
                  .map((tag) => (
                    <li
                      key={tag}
                      className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-700"
                    >
                      #{tag}
                    </li>
                  ))}
              </ul>
            )}
            {mentions.length > 0 && (
              <p className="mt-2 text-xs text-neutral-500">
                Упоминается: {mentions.map((m) => m.title ?? "запись").join(" · ")}
              </p>
            )}
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-neutral-500">Изменить</summary>
              <div className="mt-2 flex flex-col gap-2">
                <form action={toggleKnown}>
                  <input type="hidden" name="personId" value={person.id} />
                  <input type="hidden" name="known" value={String(!person.knownDirectly)} />
                  <button type="submit" className={button}>
                    {person.knownDirectly ? "Знаю только через других" : "Знаю лично"}
                  </button>
                </form>
                {everyone.length > 1 && (
                  <>
                    <form action={connect} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="personId" value={person.id} />
                      <span>Знаком с</span>
                      <OtherPeople everyone={everyone} self={person.id} />
                      <input
                        name="relation"
                        maxLength={100}
                        placeholder="кем приходятся (коллеги, друзья…)"
                        className="min-w-0 flex-1 rounded-md border border-neutral-300 px-2 py-1"
                      />
                      <button type="submit" className={button}>
                        Связать
                      </button>
                    </form>
                    <form action={merge} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="personId" value={person.id} />
                      <span>Это тот же человек, что</span>
                      <OtherPeople everyone={everyone} self={person.id} />
                      <button type="submit" className={button}>
                        Объединить
                      </button>
                    </form>
                  </>
                )}
              </div>
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AddPerson() {
  return (
    <details className="rounded-xl border border-neutral-200 bg-white p-4 text-sm">
      <summary className="cursor-pointer font-medium">+ Добавить человека</summary>
      <form action={addPerson} className="mt-2 flex flex-col gap-2">
        <input
          name="name"
          required
          maxLength={100}
          placeholder="Имя"
          aria-label="Имя"
          className="rounded-md border border-neutral-300 px-2 py-1"
        />
        <input
          name="notes"
          maxLength={500}
          placeholder="Кто это, чем занимается"
          aria-label="Заметки"
          className="rounded-md border border-neutral-300 px-2 py-1"
        />
        <input
          name="howMet"
          maxLength={300}
          placeholder="Как познакомились"
          aria-label="Как познакомились"
          className="rounded-md border border-neutral-300 px-2 py-1"
        />
        <label className="flex items-center gap-2">
          <input type="radio" name="known" value="true" defaultChecked /> Знаю лично
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="known" value="false" /> Знаю только через других
        </label>
        <button type="submit" className={`${button} self-start`}>
          Добавить
        </button>
      </form>
    </details>
  );
}

const button =
  "rounded-md border border-neutral-300 px-2 py-1 text-neutral-700 hover:bg-neutral-100";

function OtherPeople({
  everyone,
  self,
}: {
  everyone: { id: string; name: string }[];
  self: string;
}) {
  return (
    <select name="otherId" required className="rounded-md border border-neutral-300 px-2 py-1">
      {everyone
        .filter((p) => p.id !== self)
        .map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
    </select>
  );
}
