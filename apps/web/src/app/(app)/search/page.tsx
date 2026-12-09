import { checkAiLimit, limitMessage } from "@recall/core/rate-limit";
import { searchItems } from "@recall/core/search";
import { listItems, listTagsForItems } from "@recall/db";
import { KIND_LABEL, TYPE_LABEL } from "@/server/item-view";
import { getAi, getDb } from "@/server/runtime";
import {
  hasFilter,
  PERIOD_LABEL,
  parseSearchParams,
  searchHref,
  toItemFilter,
} from "@/server/search-filter";
import { requireUser } from "@/server/session";
import { ItemCard } from "../item-card";

export const metadata = { title: "Поиск · Recall" };

const selectClass = "rounded-lg border border-neutral-300 bg-white px-2 py-1.5 text-sm";

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const params = parseSearchParams(await searchParams);
  const { q } = params;
  const filter = toItemFilter(params);
  const filtered = hasFilter(params);
  const { db } = getDb();
  // A query searches by meaning and words; filters alone list the matching records, newest first.
  const limit = q ? await checkAiLimit(db, user.id, "search") : null;
  const limited = limit && !limit.ok ? limitMessage("search", limit.retryAfterMinutes) : null;
  const results = limited
    ? []
    : q
      ? await searchItems({ db, ai: getAi() }, user.id, q, 20, filter)
      : filtered
        ? (await listItems(db, user.id, { ...filter, limit: 50 })).map((item) => ({
            item,
            snippet: "",
          }))
        : [];
  const tags = await listTagsForItems(
    db,
    user.id,
    results.map((r) => r.item.id),
  );

  return (
    <div className="flex flex-col gap-4">
      <form action="/search" className="flex flex-col gap-2">
        <div className="flex gap-2">
          <input
            type="search"
            name="q"
            defaultValue={q}
            placeholder="Что ищем? Можно своими словами"
            aria-label="Поиск"
            className="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-3 py-2"
            // biome-ignore lint/a11y/noAutofocus: the page exists to type a query
            autoFocus
          />
          <button type="submit" className="rounded-lg bg-neutral-900 px-4 py-2 text-white">
            Найти
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            name="type"
            defaultValue={params.type ?? ""}
            aria-label="Источник"
            className={selectClass}
          >
            <option value="">Любой источник</option>
            {Object.entries(TYPE_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <select
            name="kind"
            defaultValue={params.kind ?? ""}
            aria-label="Тип"
            className={selectClass}
          >
            <option value="">Любой тип</option>
            {Object.entries(KIND_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <select
            name="period"
            defaultValue={params.period ?? ""}
            aria-label="Когда сохранено"
            className={selectClass}
          >
            <option value="">За всё время</option>
            {Object.entries(PERIOD_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          {params.tag && (
            <>
              <input type="hidden" name="tag" value={params.tag} />
              <a
                href={searchHref({ ...params, tag: undefined })}
                className="rounded-full bg-neutral-900 px-3 py-1 text-sm text-white"
                title="Убрать тег"
              >
                #{params.tag} ✕
              </a>
            </>
          )}
          {filtered && (
            <a href={searchHref({ q })} className="text-sm text-neutral-500 hover:underline">
              Сбросить фильтры
            </a>
          )}
        </div>
      </form>
      <a
        href={q ? `/chat?q=${encodeURIComponent(q)}` : "/chat"}
        className="rounded-xl border border-blue-300 bg-blue-50 px-4 py-2.5 text-sm font-medium text-blue-900 hover:bg-blue-100"
      >
        ✦ {q ? `Спросить ИИ: «${q}»` : "Задать вопрос ИИ по своей базе"}
      </a>
      {limited && <p className="rounded-lg bg-amber-50 px-4 py-3 text-amber-900">{limited}</p>}
      {!limited && (q || filtered) && results.length === 0 && (
        <p className="text-neutral-600">
          Ничего не нашлось. Попробуйте сказать по-другому или убрать фильтры.
        </p>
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
