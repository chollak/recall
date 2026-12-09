import { buildFamilyTree, type TreePerson } from "@recall/core/people-view";
import { DEMO_FAMILY_TAG, loadPeopleGraph } from "@recall/db";
import Link from "next/link";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { PeopleTabs } from "../people-tabs";
import { addDemoFamily, dropDemoFamily } from "./actions";

export const metadata = { title: "Семейное дерево · Recall" };

function Chip({ person }: { person: TreePerson }) {
  return (
    <Link
      href={`/people/${person.id}`}
      className={`flex min-w-28 flex-col rounded-xl border px-3 py-2 active:scale-[0.98] ${person.isMe ? "border-amber-400 bg-amber-50" : "border-neutral-200 bg-white hover:bg-neutral-50"}`}
    >
      <span className="font-medium">{person.isMe ? `${person.name} (я)` : person.name}</span>
      {person.caption && <span className="text-xs text-neutral-500">{person.caption}</span>}
    </Link>
  );
}

export default async function FamilyTreePage() {
  const user = await requireUser();
  const graph = await loadPeopleGraph(getDb().db, user.id);
  const { rows, family } = buildFamilyTree(graph);
  const hasDemo = graph.nodes.some((n) => n.tags.includes(DEMO_FAMILY_TAG));
  return (
    <div className="flex flex-col gap-4">
      <PeopleTabs current="tree" />
      {hasDemo ? (
        <form
          action={dropDemoFamily}
          className="flex items-center justify-between gap-3 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900"
        >
          <span>Это пример семьи с пометкой «демо». Ваши контакты не тронуты.</span>
          <button
            type="submit"
            className="shrink-0 rounded-xl border border-amber-300 px-3 py-2 active:scale-[0.98]"
          >
            Убрать пример
          </button>
        </form>
      ) : (
        <form action={addDemoFamily} className="flex justify-end">
          <button
            type="submit"
            className="rounded-xl border border-neutral-300 bg-white px-4 py-2.5 text-sm active:scale-[0.98]"
          >
            Показать пример семьи
          </button>
        </form>
      )}
      {rows.length === 0 && family.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-neutral-300 p-6 text-neutral-600">
          <p className="font-medium text-neutral-900">Дерево пока пустое</p>
          <p className="mt-2 text-sm">
            В контактах iPhone откройте свою карточку → «Изменить» → «добавить связанного человека»
            и укажите маму, брата, детей. Затем в{" "}
            <Link href="/import#contacts" className="underline">
              настройках
            </Link>{" "}
            выберите свою карточку в поле «Это я». Родство между другими (сын брата) тоже работает.
          </p>
        </div>
      ) : (
        <ol className="flex flex-col gap-1">
          {rows.map((row, i) => (
            <li key={row.generation} className="flex flex-col gap-2">
              {i > 0 && <div aria-hidden className="mx-auto h-4 w-px bg-neutral-300" />}
              <section className="rounded-2xl border border-neutral-200 bg-neutral-50 p-3">
                <h2 className="mb-2 text-xs uppercase tracking-wide text-neutral-500">
                  {row.title} · {row.people.length}
                </h2>
                <div className="flex flex-wrap gap-2">
                  {row.people.map((p) => (
                    <Chip key={p.id} person={p} />
                  ))}
                </div>
              </section>
            </li>
          ))}
        </ol>
      )}
      {family.length > 0 && (
        <section className="rounded-2xl border border-neutral-200 p-3">
          <h2 className="mb-1 text-xs uppercase tracking-wide text-neutral-500">
            Родные без указанного родства · {family.length}
          </h2>
          <p className="mb-2 text-sm text-neutral-500">
            Укажите в контактах, кем они приходятся, и они встанут на своё место.
          </p>
          <div className="flex flex-wrap gap-2">
            {family.map((p) => (
              <Chip key={p.id} person={p} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
