import { findIntroPath, listItemsForPerson, listPeople } from "@recall/db";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";

export const metadata = { title: "Люди · Recall" };

export default async function PeoplePage() {
  const user = await requireUser();
  const { db } = getDb();
  const everyone = await listPeople(db, user.id);
  if (everyone.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-neutral-300 p-8 text-center">
        <h1 className="text-xl font-semibold">Здесь появятся люди</h1>
        <p className="mt-2 text-neutral-600">
          Пишите боту о встречах и знакомствах, и здесь появятся карточки людей.
        </p>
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
    <ul className="flex flex-col gap-3">
      {cards.map(({ person, path, mentions }) => (
        <li key={person.id} className="rounded-xl border border-neutral-200 bg-white p-4">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-medium">{person.name}</h2>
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
        </li>
      ))}
    </ul>
  );
}
