import { searchItems } from "@recall/core/search";
import { listTagsForItems } from "@recall/db";
import { getAi, getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { ItemCard } from "../item-card";

export const metadata = { title: "Поиск · Recall" };

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const user = await requireUser();
  const raw = (await searchParams).q;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, 300) ?? "";
  const { db } = getDb();
  const results = q ? await searchItems({ db, ai: getAi() }, user.id, q) : [];
  const tags = await listTagsForItems(
    db,
    user.id,
    results.map((r) => r.item.id),
  );

  return (
    <div className="flex flex-col gap-4">
      <form action="/search" className="flex gap-2">
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Что ищем? Можно своими словами"
          aria-label="Поиск"
          className="flex-1 rounded-lg border border-neutral-300 bg-white px-3 py-2"
          // biome-ignore lint/a11y/noAutofocus: the page exists to type a query
          autoFocus
        />
        <button type="submit" className="rounded-lg bg-neutral-900 px-4 py-2 text-white">
          Найти
        </button>
      </form>
      {q && results.length === 0 && (
        <p className="text-neutral-600">Ничего не нашлось. Попробуйте сказать по-другому.</p>
      )}
      <ul className="flex flex-col gap-3">
        {results.map(({ item, snippet }) => (
          <ItemCard
            key={item.id}
            item={item}
            tags={tags.get(item.id) ?? []}
            timezone={user.timezone}
            snippet={snippet}
          />
        ))}
      </ul>
    </div>
  );
}
