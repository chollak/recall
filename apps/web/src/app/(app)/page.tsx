import { listItems, listTagsForItems, listUpcomingReminders } from "@recall/db";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { ItemCard } from "./item-card";

export default async function FeedPage() {
  const user = await requireUser();
  const { db } = getDb();
  const items = await listItems(db, user.id, { limit: 50 });
  const upcoming = await listUpcomingReminders(db, user.id, 5);
  const tags = await listTagsForItems(
    db,
    user.id,
    items.map((i) => i.id),
  );
  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-neutral-300 p-8 text-center">
        <h1 className="text-xl font-semibold">Здесь появятся ваши записи</h1>
        <p className="mt-2 text-neutral-600">
          Перешлите боту ссылку, заметку или голосовое, и запись появится в ленте.
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {upcoming.length > 0 && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <h2 className="text-sm font-medium text-amber-900">Ближайшие напоминания</h2>
          <ul className="mt-2 flex flex-col gap-1 text-sm text-amber-900">
            {upcoming.map((r) => (
              <li key={r.id}>
                {r.remindAt.toLocaleString("ru-RU", {
                  timeZone: user.timezone,
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
                {" · "}
                {r.title ?? "запись"}
              </li>
            ))}
          </ul>
        </section>
      )}
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <ItemCard
            key={item.id}
            item={item}
            tags={tags.get(item.id) ?? []}
            timezone={user.timezone}
          />
        ))}
      </ul>
    </div>
  );
}
