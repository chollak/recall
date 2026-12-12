import { INBOX_DAYS, listInbox, listTagsForItems } from "@recall/db";
import { displayTitle, domainOf, TYPE_LABEL } from "@/server/item-view";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { reviewItem } from "../edit-actions";
import { ItemChips } from "../item-chips";

export const metadata = { title: "Входящие · Recall" };

export default async function InboxPage() {
  const user = await requireUser();
  const { db } = getDb();
  const items = await listInbox(db, user.id);
  const tags = await listTagsForItems(
    db,
    user.id,
    items.map((i) => i.id),
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="text-2xl font-semibold text-neutral-900">
          Входящие {items.length > 0 && <span className="text-neutral-500">{items.length}</span>}
        </h1>
        {items.length > 1 && (
          <form action={reviewItem}>
            <button type="submit" className="text-sm text-neutral-500 hover:text-black">
              Всё верно, убрать все
            </button>
          </form>
        )}
      </div>
      <p className="text-sm text-neutral-500">
        Новые записи из бота. ИИ уже разложил их; поправьте тип, папку или теги, если он ошибся, и
        нажмите «Ок». Через {INBOX_DAYS} дней запись уходит отсюда сама.
      </p>
      {items.length === 0 && (
        <p className="rounded-xl border border-dashed border-neutral-300 p-8 text-center text-neutral-500">
          Всё разобрано.
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {items.map((item) => {
          const domain = domainOf(item.sourceUrl);
          return (
            <li
              key={item.id}
              className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-white p-4 [overflow-wrap:anywhere]"
            >
              <p className="text-xs text-neutral-500">
                {TYPE_LABEL[item.type]}
                {domain && ` · ${domain}`}
                {" · "}
                {item.createdAt.toLocaleString("ru-RU", {
                  timeZone: user.timezone,
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </p>
              <div>
                <a href={`/items/${item.id}`} className="font-medium hover:underline">
                  {displayTitle(item)}
                </a>
                {item.summary && (
                  <p className="mt-1 text-sm leading-relaxed text-neutral-600">{item.summary}</p>
                )}
              </div>
              <ItemChips item={item} tags={tags.get(item.id) ?? []} />
              <form action={reviewItem}>
                <input type="hidden" name="itemId" value={item.id} />
                <button
                  type="submit"
                  className="w-full rounded-lg bg-neutral-900 py-2 text-sm font-medium text-white sm:w-auto sm:px-8"
                >
                  Ок
                </button>
              </form>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
