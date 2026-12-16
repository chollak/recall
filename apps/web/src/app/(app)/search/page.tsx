import type { ChatAnswer } from "@recall/core/chat";
import { checkAiLimit, limitMessage } from "@recall/core/rate-limit";
import { searchItems } from "@recall/core/search";
import { findTopicByTitle, listItems, listTagsForItems, listUserTagNames } from "@recall/db";
import { KIND_LABEL, TYPE_LABEL } from "@/server/item-view";
import { askRecall } from "@/server/recall-go";
import { getAi, getDb, getRecallGo } from "@/server/runtime";
import {
  hasFilter,
  PERIOD_LABEL,
  parseSearchParams,
  searchHref,
  toItemFilter,
} from "@/server/search-filter";
import { requireUser } from "@/server/session";
import { AnswerCard } from "../answer-card";
import { Icon } from "../icons";
import { ItemCard } from "../item-card";

export const metadata = { title: "Спросить · Recall" };

const selectClass = "rounded-lg border border-neutral-300 bg-white px-2 py-2 text-sm";

/** Questions that show what «Спросить ИИ» is for; each opens as an asked question. */
const EXAMPLES = [
  "Что я сохранял про продуктивность?",
  "Кто из знакомых разбирается в финтехе?",
  "Какие идеи у меня были для Recall?",
];

/** The empty page teaches the two ways to look: by words and by asking. */
function AskHelp({ tags }: { tags: string[] }) {
  return (
    <div className="flex flex-col gap-5 pt-2">
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="font-medium text-neutral-900">Найти</dt>
          <dd className="text-neutral-600">Записи по словам и по смыслу, самые близкие сверху.</dd>
        </div>
        <div>
          <dt className="font-medium text-neutral-900">Спросить ИИ</dt>
          <dd className="text-neutral-600">
            Ответ на вопрос по вашей базе, со ссылками на записи, откуда он взят.
          </dd>
        </div>
      </dl>
      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-neutral-500">Например</h2>
        <ul className="flex flex-col gap-2">
          {EXAMPLES.map((question) => (
            <li key={question}>
              <a
                href={`/search?q=${encodeURIComponent(question)}&ask=1`}
                className="flex items-center gap-2 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-neutral-800 transition-colors hover:border-neutral-300"
              >
                <Icon name="sparkle" className="size-4 text-neutral-400" />
                {question}
              </a>
            </li>
          ))}
        </ul>
      </section>
      {tags.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-neutral-500">Частые теги</h2>
          <ul className="flex flex-wrap gap-2">
            {tags.map((tag) => (
              <li key={tag}>
                <a
                  href={`/search?tag=${encodeURIComponent(tag)}`}
                  className="block rounded-full bg-neutral-100 px-3 py-1.5 text-sm text-neutral-700 transition-colors hover:bg-neutral-200"
                >
                  #{tag}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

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
  // Questions are capped by the Go program, which answers them; searches here.
  const limit = q && !ask ? await checkAiLimit(db, user.id, "search") : null;
  let limited = limit && !limit.ok ? limitMessage("search", limit.retryAfterMinutes) : null;
  let answer: ChatAnswer | null = null;
  if (ask && q) {
    const asked = await askRecall(getRecallGo(), user.id, q);
    if (asked.ok) {
      const pages = await Promise.all(
        asked.topicTitles.map((t) => findTopicByTitle(db, user.id, t)),
      );
      answer = {
        ...asked.answer,
        topics: pages.flatMap((p) => (p ? [{ id: p.id, title: p.title }] : [])),
      };
    } else {
      limited = limitMessage("chat", asked.retryAfterMinutes);
    }
  }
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

  const activeFilters = [params.type, params.kind, params.period].filter(Boolean).length;
  const idle = !q && !filtered;
  const suggestions = idle ? await listUserTagNames(db, user.id, 12) : [];

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold text-neutral-900">Спросить</h1>
      <form action="/search" className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative min-w-0 flex-1">
            <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-neutral-400">
              <Icon name="search" />
            </span>
            <input
              type="search"
              name="q"
              defaultValue={q}
              placeholder="Слово, тема или вопрос…"
              aria-label="Поиск или вопрос"
              autoComplete="off"
              enterKeyHint="search"
              className="w-full rounded-xl border border-neutral-300 bg-white py-2.5 pr-4 pl-10 text-base focus:border-neutral-500"
            />
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              className="flex-1 rounded-xl border border-neutral-300 bg-white px-4 py-2.5 text-neutral-800 transition-colors hover:bg-neutral-100 sm:flex-none"
            >
              Найти
            </button>
            <button
              type="submit"
              name="ask"
              value="1"
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-neutral-900 px-4 py-2.5 font-medium text-white transition-colors hover:bg-neutral-800 sm:flex-none"
            >
              <Icon name="sparkle" />
              Спросить ИИ
            </button>
          </div>
        </div>
        <details open={activeFilters > 0} className="group text-sm">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 self-start text-neutral-600 hover:text-neutral-900 [&::-webkit-details-marker]:hidden">
            <Icon name="filter" />
            Фильтры
            {activeFilters > 0 && (
              <span className="rounded-full bg-neutral-900 px-1.5 text-xs leading-5 text-white tabular-nums">
                {activeFilters}
              </span>
            )}
            <Icon
              name="chevronDown"
              className="size-4 transition-transform group-open:rotate-180"
            />
          </summary>
          <div className="mt-2 flex flex-wrap items-center gap-2">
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
          </div>
        </details>
        {(params.tag || filtered) && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {params.tag && (
              <>
                <input type="hidden" name="tag" value={params.tag} />
                <a
                  href={searchHref({ ...params, tag: undefined })}
                  aria-label={`Убрать тег ${params.tag}`}
                  className="flex items-center gap-1 rounded-full bg-neutral-900 py-1 pr-2 pl-3 text-white"
                >
                  #{params.tag}
                  <Icon name="close" className="size-3.5" />
                </a>
              </>
            )}
            {filtered && (
              <a href={searchHref({ q })} className="text-neutral-500 hover:underline">
                Сбросить фильтры
              </a>
            )}
          </div>
        )}
      </form>
      {idle && <AskHelp tags={suggestions} />}
      {limited && <p className="rounded-lg bg-amber-50 px-4 py-3 text-amber-900">{limited}</p>}
      {answer && <AnswerCard result={answer} />}
      {!ask && q && !limited && (
        <a
          href={`/search?q=${encodeURIComponent(q)}&ask=1`}
          className="flex items-center gap-1.5 self-start text-sm text-blue-700 hover:underline"
        >
          <Icon name="sparkle" />
          Спросить ИИ: «{q}»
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
