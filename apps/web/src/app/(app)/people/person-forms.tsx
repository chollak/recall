import { addPerson, connect, merge, toggleKnown } from "./actions";

export function AddPerson() {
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

export const button =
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

/** Rarely used corrections for one card: how the user knows them, who they know, duplicates. */
export function PersonManage({
  person,
  everyone,
}: {
  person: { id: string; knownDirectly: boolean };
  everyone: { id: string; name: string }[];
}) {
  return (
    <div className="flex flex-col gap-2">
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
  );
}
