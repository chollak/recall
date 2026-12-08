import { listItems, listTagsForItems } from "@recall/db";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { ItemCard } from "./item-card";

export default async function FeedPage() {
  const user = await requireUser();
  const { db } = getDb();
  const items = await listItems(db, user.id, { limit: 50 });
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
  );
}
