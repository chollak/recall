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
import { Icon } from "./icons";
import { shortDate } from "./ideas/thought-view";
import { retryItem } from "./item-actions";

/**
 * A record in a list. The whole card opens the record (its title link stretches over it);
 * the folder, source and tag links sit above that layer. Deleting lives on the record page,
 * so a feed of fifty cards is not fifty «Удалить» buttons.
 */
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
    <li className="relative rounded-2xl border border-neutral-200 bg-white p-4 transition-colors [overflow-wrap:anywhere] hover:border-neutral-300">
      <div className="flex min-w-0 items-center gap-2 text-xs text-neutral-500">
        <span className="flex shrink-0 items-center gap-1.5">
          {item.kind && (
            <span aria-hidden className={`size-2 rounded-full ${KIND_DOT[item.kind]}`} />
          )}
          {item.kind ? KIND_LABEL[item.kind] : TYPE_LABEL[item.type]}
        </span>
        {item.status === "ready" && (
          <>
            <span aria-hidden>·</span>
            <a href={`/library?folder=${item.para}`} className="relative z-10 hover:underline">
              {PARA_LABEL[item.para]}
            </a>
          </>
        )}
        {href && domain && (
          <>
            <span aria-hidden>·</span>
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="relative z-10 flex min-w-0 items-center gap-1 hover:underline"
            >
              <span className="truncate">{domain}</span>
              <Icon name="external" className="size-3" />
            </a>
          </>
        )}
        <time dateTime={item.createdAt.toISOString()} className="ml-auto shrink-0 text-neutral-400">
          {shortDate(item.createdAt, timezone)}
        </time>
      </div>
      <h2 className="mt-1.5 leading-snug font-medium text-neutral-900">
        <a href={`/items/${item.id}`} className="after:absolute after:inset-0 after:rounded-2xl">
          {title}
        </a>
      </h2>
      {item.summary && <p className="mt-1 line-clamp-3 text-sm text-neutral-600">{item.summary}</p>}
      {snippet && snippet !== item.summary && (
        <blockquote className="mt-2 line-clamp-3 border-l-2 border-neutral-200 pl-3 text-sm text-neutral-500">
          {snippet}
        </blockquote>
      )}
      {tags.length > 0 && (
        <ul className="mt-2.5 flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <li key={tag}>
              <a
                href={`/search?tag=${encodeURIComponent(tag)}`}
                className="relative z-10 block rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-700 hover:bg-neutral-200"
              >
                #{tag}
              </a>
            </li>
          ))}
        </ul>
      )}
      {status && (
        <div className="mt-2 flex items-center gap-3 text-xs">
          <span className={item.status === "failed" ? "text-red-600" : "text-neutral-500"}>
            {status}
          </span>
          {item.status === "failed" && (
            <form action={retryItem} className="relative z-10">
              <input type="hidden" name="itemId" value={item.id} />
              <button type="submit" className="text-neutral-700 underline hover:text-neutral-900">
                Повторить
              </button>
            </form>
          )}
        </div>
      )}
    </li>
  );
}
