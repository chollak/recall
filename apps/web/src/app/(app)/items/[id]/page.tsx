import { getItem, listItemTagNames, listPeopleForItem, listRelatedItems } from "@recall/db";
import { notFound } from "next/navigation";
import { z } from "zod";
import {
  displayTitle,
  domainOf,
  KIND_DOT,
  KIND_LABEL,
  PARA_LABEL,
  statusLabel,
  TYPE_LABEL,
} from "@/server/item-view";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { removeItem, retryItem } from "../../item-actions";

export const metadata = { title: "Запись · Recall" };

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const { db } = getDb();
  const item = await getItem(db, user.id, id.data);
  if (!item) notFound();
  const [tags, related, people] = await Promise.all([
    listItemTagNames(db, user.id, item.id),
    listRelatedItems(db, user.id, item.id, 5),
    listPeopleForItem(db, user.id, item.id),
  ]);
  const domain = domainOf(item.sourceUrl);
  const status = statusLabel(item);
  const original = item.rawText?.trim();
  const showOriginal = original && original !== item.cleanText?.trim();

  return (
    <article className="flex max-w-[65ch] flex-col gap-4 [overflow-wrap:anywhere]">
      <a href="/library" className="text-sm text-neutral-500 hover:text-black">
        ← Библиотека
      </a>
      <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
        <span className="flex items-center gap-1.5">
          {item.kind && (
            <span aria-hidden className={`size-2 rounded-full ${KIND_DOT[item.kind]}`} />
          )}
          {item.kind ? KIND_LABEL[item.kind] : TYPE_LABEL[item.type]}
        </span>
        <span aria-hidden>·</span>
        <a href={`/library?folder=${item.para}`} className="hover:underline">
          {PARA_LABEL[item.para]}
        </a>
        <span aria-hidden>·</span>
        <span>{item.createdAt.toLocaleString("ru-RU", { timeZone: user.timezone })}</span>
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
          className="text-sm text-blue-700 hover:underline"
        >
          {domain} ↗
        </a>
      )}
      {item.summary && (
        <p className="text-[17px] leading-relaxed text-neutral-600">{item.summary}</p>
      )}
      {tags.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <li
              key={tag}
              className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-700"
            >
              #{tag}
            </li>
          ))}
        </ul>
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
