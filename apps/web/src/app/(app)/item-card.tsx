import type { Item } from "@recall/db";
import {
  displayTitle,
  domainOf,
  KIND_DOT,
  KIND_LABEL,
  PARA_LABEL,
  statusLabel,
  TYPE_LABEL,
} from "@/server/item-view";
import { removeItem, retryItem } from "./item-actions";

export function ItemCard({
  item,
  tags,
  timezone,
  snippet,
}: {
  item: Item;
  tags: string[];
  timezone: string;
  /** Matched fragment, shown on search results. */
  snippet?: string | undefined;
}) {
  const domain = domainOf(item.sourceUrl);
  const href = domain ? item.sourceUrl : null;
  const status = statusLabel(item);
  const title = displayTitle(item);
  return (
    <li className="rounded-xl border border-neutral-200 bg-white p-4 [overflow-wrap:anywhere]">
      <div className="flex items-center gap-2 text-xs text-neutral-500">
        <span className="flex items-center gap-1.5">
          {item.kind && (
            <span aria-hidden className={`size-2 rounded-full ${KIND_DOT[item.kind]}`} />
          )}
          {item.kind ? KIND_LABEL[item.kind] : TYPE_LABEL[item.type]}
        </span>
        {item.status === "ready" && (
          <>
            <span aria-hidden>·</span>
            <a href={`/library?folder=${item.para}`} className="hover:underline">
              {PARA_LABEL[item.para]}
            </a>
          </>
        )}
        {href && domain && (
          <>
            <span aria-hidden>·</span>
            <a href={href} target="_blank" rel="noopener noreferrer" className="hover:underline">
              {domain} ↗
            </a>
          </>
        )}
      </div>
      <h2 className="mt-1 font-medium">
        <a href={`/items/${item.id}`} className="hover:underline">
          {title}
        </a>
      </h2>
      {item.summary && <p className="mt-1 text-sm text-neutral-600">{item.summary}</p>}
      {snippet && snippet !== item.summary && (
        <blockquote className="mt-2 line-clamp-3 border-l-2 border-neutral-200 pl-3 text-sm text-neutral-500">
          {snippet}
        </blockquote>
      )}
      {tags.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <li key={tag}>
              <a
                href={`/search?tag=${encodeURIComponent(tag)}`}
                className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-700 hover:bg-neutral-200"
              >
                #{tag}
              </a>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs text-neutral-400">
        {item.createdAt.toLocaleString("ru-RU", { timeZone: timezone })}
        {status && (
          <span className={item.status === "failed" ? "text-red-600" : undefined}>
            {" · "}
            {status}
          </span>
        )}
      </p>
      <div className="mt-2 flex gap-3 text-xs text-neutral-500">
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
            <button type="submit" className="text-red-600 underline">
              Да, удалить запись
            </button>
          </form>
        </details>
      </div>
    </li>
  );
}
