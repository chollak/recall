import { findIntroPath, listPeople } from "@recall/db";
import { z } from "zod";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { filterPeople, type PeopleScope, SCOPE_LABEL } from "./filter";
import { PeopleTabs } from "./people-tabs";
import { AddPerson } from "./person-forms";

export const metadata = { title: "Люди · Recall" };

const paramsSchema = z.object({
  q: z.preprocess((v) => [v].flat()[0], z.string().max(100).catch("")).default(""),
  scope: z
    .preprocess((v) => [v].flat()[0], z.enum(["all", "direct", "through"]).catch("all"))
    .default("all"),
});

function href(q: string, scope: PeopleScope): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (scope !== "all") params.set("scope", scope);
  const query = params.toString();
  return query ? `/people?${query}` : "/people";
}

export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const { db } = getDb();
  const { q, scope } = paramsSchema.parse(await searchParams);
  const everyone = await listPeople(db, user.id);
  if (everyone.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold text-neutral-900">Люди</h1>
        <div className="rounded-xl border border-dashed border-neutral-300 p-8 text-center">
          <p className="font-medium">Здесь появятся люди</p>
          <p className="mt-2 text-neutral-600">
            Пишите боту о встречах и знакомствах, и здесь появятся карточки людей.
          </p>
        </div>
        <AddPerson />
      </div>
    );
  }
  const shown = filterPeople(everyone, q, scope);
  const paths = new Map(
    await Promise.all(
      shown
        .filter((p) => !p.knownDirectly)
        .map(async (p) => [p.id, await findIntroPath(db, user.id, p.id)] as const),
    ),
  );

  return (
    <div className="flex flex-col gap-4">
      <PeopleTabs current="list" />
      <h1 className="text-2xl font-semibold text-neutral-900">
        Люди <span className="text-neutral-400 tabular-nums">{everyone.length}</span>
      </h1>
      <form action="/people" className="flex gap-2">
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Имя, чем занимается, тег"
          aria-label="Найти человека"
          className="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-3 py-2"
        />
        {scope !== "all" && <input type="hidden" name="scope" value={scope} />}
        <button type="submit" className="rounded-lg bg-neutral-900 px-4 py-2 text-white">
          Найти
        </button>
      </form>
      <nav aria-label="Кого показать" className="flex flex-wrap gap-2 text-sm">
        {(Object.keys(SCOPE_LABEL) as PeopleScope[]).map((s) => (
          <a
            key={s}
            href={href(q, s)}
            className={
              s === scope
                ? "rounded-full bg-neutral-900 px-3 py-1 text-white"
                : "rounded-full bg-neutral-100 px-3 py-1 text-neutral-700 hover:bg-neutral-200"
            }
          >
            {SCOPE_LABEL[s]}
          </a>
        ))}
      </nav>
      {shown.length === 0 && <p className="text-sm text-neutral-500">Никого не нашлось.</p>}
      <ul className="flex flex-col divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white">
        {shown.map((person) => {
          const path = paths.get(person.id);
          return (
            <li key={person.id}>
              <a
                href={`/people/${person.id}`}
                className="flex flex-col gap-0.5 px-4 py-3 hover:bg-neutral-50"
              >
                <span className="font-medium">{person.name}</span>
                {person.notes && (
                  <span className="line-clamp-1 text-sm text-neutral-600">{person.notes}</span>
                )}
                {!person.knownDirectly && (
                  <span className="text-xs text-neutral-500">
                    {path
                      ? `через ${path
                          .slice(0, -1)
                          .map((s) => s.name)
                          .join(" → ")}`
                      : "пока не знаю, как выйти"}
                  </span>
                )}
              </a>
            </li>
          );
        })}
      </ul>
      <AddPerson />
    </div>
  );
}
