import {
  getItem,
  listItemTagNames,
  listPeopleForItem,
  listRelatedItems,
  listTagsForItems,
  listThoughts,
} from "@recall/db";
import { notFound } from "next/navigation";
import { z } from "zod";
import { displayTitle, domainOf, relatedReason, statusLabel, TYPE_LABEL } from "@/server/item-view";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { Icon } from "../../icons";
import { shortDate } from "../../ideas/thought-view";
import { removeItem, retryItem } from "../../item-actions";
import { ItemChips } from "../../item-chips";

export const metadata = { title: "Запись · Recall" };

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const { db } = getDb();
  const item = await getItem(db, user.id, id.data);
  if (!item) notFound();
  const [tags, related, people, thoughts] = await Promise.all([
    listItemTagNames(db, user.id, item.id),
    listRelatedItems(db, user.id, item.id, 5),
    listPeopleForItem(db, user.id, item.id),
    listThoughts(db, user.id, { itemId: item.id }),
  ]);
  const relatedTags = await listTagsForItems(
    db,
    user.id,
    related.map((r) => r.id),
  );
  const domain = domainOf(item.sourceUrl);
  const status = statusLabel(item);
  const original = item.rawText?.trim();
  const showOriginal = original && original !== item.cleanText?.trim();

  return (
    <article className="flex max-w-[65ch] flex-col gap-4 [overflow-wrap:anywhere]">
      <a
        href="/library"
        className="flex items-center gap-1.5 self-start text-sm text-neutral-500 hover:text-neutral-900"
      >
        <Icon name="arrowLeft" />
        Библиотека
      </a>
      <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
        <span>{TYPE_LABEL[item.type]}</span>
        <span aria-hidden>·</span>
        <time dateTime={item.createdAt.toISOString()}>
          {shortDate(item.createdAt, user.timezone)}
        </time>
        {status && <span className="text-amber-700">· {status}</span>}
      </div>
      <h1 className="text-2xl leading-tight font-semibold text-neutral-900">
        {displayTitle(item)}
      </h1>
      {item.sourceUrl && domain && (
        <a
          href={item.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-1 self-start text-sm text-blue-700 hover:underline"
        >
          {domain}
          <Icon name="external" className="size-3.5" />
        </a>
      )}
      {item.summary && (
        <p className="text-[17px] leading-relaxed text-neutral-600">{item.summary}</p>
      )}
      {item.status === "ready" && <ItemChips item={item} tags={tags} />}
      {item.status === "ready" && (
        <a
          href={`/search?q=${encodeURIComponent(`Что я знаю про «${displayTitle(item).slice(0, 80)}»?`)}&ask=1`}
          className="flex items-center gap-1.5 self-start text-sm text-blue-700 hover:underline"
        >
          <Icon name="sparkle" />
          Спросить ИИ, что ещё есть об этом
        </a>
      )}
      {thoughts.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-medium text-neutral-500">Мысли из этой записи</h2>
          <ul className="flex flex-col gap-2">
            {thoughts.map((t) => (
              <li key={t.id}>
                <a
                  href={`/ideas/${t.id}`}
                  className={`block rounded-xl border px-4 py-3 hover:border-neutral-300 ${
                    t.status === "dismissed"
                      ? "border-dashed border-neutral-200 text-neutral-400"
                      : "border-neutral-200 bg-white"
                  }`}
                >
                  <span className="font-medium">{t.title}</span>
                  {t.status === "proposed" && (
                    <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">
                      ждёт решения
                    </span>
                  )}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {item.cleanText && (
        <section>
          <h2 className="mb-1 text-sm font-medium text-neutral-500">Текст</h2>
          <p className="text-[17px] leading-[1.75] whitespace-pre-wrap">{item.cleanText}</p>
        </section>
      )}
      {showOriginal && (
        <details className="text-sm">
          <summary className="cursor-pointer text-neutral-500">Как было написано</summary>
          <p className="mt-2 whitespace-pre-wrap text-neutral-600">{original}</p>
        </details>
      )}
      {people.length > 0 && (
        <section>
          <h2 className="mb-1 text-sm font-medium text-neutral-500">Люди</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {people.map((p) => (
              <li key={p.id}>
                <a href={`/people/${p.id}`} className="hover:underline">
                  {p.name}
                </a>
                {p.notes && <span className="text-neutral-500"> · {p.notes}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {related.length > 0 && (
        <section>
          <h2 className="mb-1 text-sm font-medium text-neutral-500">Похожие записи</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {related.map((r) => (
              <li key={r.id}>
                <a href={`/items/${r.id}`} className="hover:underline">
                  {r.title ?? "Без названия"}
                </a>
                <span className="text-xs text-neutral-500">
                  {" · "}
                  {relatedReason(tags, relatedTags.get(r.id) ?? [])}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="flex gap-3 border-t border-neutral-200 pt-3 text-sm text-neutral-500">
        {item.status === "failed" && (
          <form action={retryItem}>
            <input type="hidden" name="itemId" value={item.id} />
            <button type="submit" className="underline hover:text-black">
              Повторить
            </button>
          </form>
        )}
        <details>
          <summary className="cursor-pointer hover:text-black">Удалить</summary>
          <form action={removeItem} className="mt-1">
            <input type="hidden" name="itemId" value={item.id} />
            <input type="hidden" name="back" value="feed" />
            <button type="submit" className="text-red-600 underline">
              Да, удалить запись
            </button>
          </form>
        </details>
      </div>
    </article>
  );
}
