import { answerQuestion } from "@recall/core/chat";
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
import { AnswerCard } from "../answer-card";
import { ItemCard } from "../item-card";

export const metadata = { title: "Спросить · Recall" };

const selectClass = "rounded-lg border border-neutral-300 bg-white px-2 py-1.5 text-sm";

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const raw = await searchParams;
  const params = parseSearchParams(raw);
  // «Спросить ИИ» was pressed: answer from the base instead of listing matches.
  const ask = [raw.ask].flat()[0] === "1";
  const { q } = params;
  const filter = toItemFilter(params);
  const filtered = hasFilter(params);
  const { db } = getDb();
  // A query searches by meaning and words; filters alone list the matching records, newest first.
  const limit = q ? await checkAiLimit(db, user.id, ask ? "chat" : "search") : null;
  const limited =
    limit && !limit.ok ? limitMessage(ask ? "chat" : "search", limit.retryAfterMinutes) : null;
  const answer =
    ask && q && !limited ? await answerQuestion({ db, ai: getAi() }, user.id, q) : null;
  const results =
    limited || answer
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
            placeholder="Найти или спросить: «что я решил про хостинг?»"
            aria-label="Поиск или вопрос"
            className="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-3 py-2"
            // biome-ignore lint/a11y/noAutofocus: the page exists to type a query
            autoFocus
          />
          <button type="submit" className="rounded-lg bg-neutral-900 px-4 py-2 text-white">
            Найти
          </button>
          <button
            type="submit"
            name="ask"
            value="1"
            className="rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 font-medium text-blue-900 hover:bg-blue-100"
            title="Ответ ИИ по вашей базе с источниками"
          >
            ✦<span className="hidden sm:inline"> Спросить ИИ</span>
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
      {limited && <p className="rounded-lg bg-amber-50 px-4 py-3 text-amber-900">{limited}</p>}
      {answer && <AnswerCard result={answer} />}
      {!ask && q && !limited && (
        <a
          href={`/search?q=${encodeURIComponent(q)}&ask=1`}
          className="self-start text-sm text-blue-700 hover:underline"
        >
          ✦ Спросить ИИ: «{q}»
        </a>
      )}
      {!limited && !answer && (q || filtered) && results.length === 0 && (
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
