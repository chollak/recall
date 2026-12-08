import { listItems } from "@recall/db";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";

export default async function FeedPage() {
  const user = await requireUser();
  const items = await listItems(getDb().db, user.id, { limit: 50 });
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
        <li key={item.id} className="rounded-xl border border-neutral-200 bg-white p-4">
          <p className="font-medium">
            {item.title ?? item.sourceUrl ?? item.rawText?.slice(0, 80)}
          </p>
          {item.summary && <p className="mt-1 text-sm text-neutral-600">{item.summary}</p>}
          <p className="mt-2 text-xs text-neutral-400">
            {item.createdAt.toLocaleString("ru-RU", { timeZone: user.timezone })} · {item.status}
          </p>
        </li>
      ))}
    </ul>
  );
}
