import {
  countItemsByPara,
  listItems,
  listTagsForItems,
  listUpcomingReminders,
  schema,
} from "@recall/db";
import { z } from "zod";
import { KIND_LABEL, PARA_LABEL } from "@/server/item-view";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { ItemCard } from "./item-card";

const filterSchema = z.object({
  folder: z.enum(schema.paraEnum.enumValues).optional().catch(undefined),
  kind: z.enum(schema.itemKindEnum.enumValues).optional().catch(undefined),
});

type Filter = z.infer<typeof filterSchema>;

function feedHref(filter: Filter): string {
  const params = new URLSearchParams();
  if (filter.folder) params.set("folder", filter.folder);
  if (filter.kind) params.set("kind", filter.kind);
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

function Chip({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <a
      href={href}
      className={
        active
          ? "rounded-full bg-neutral-900 px-3 py-1 text-white"
          : "rounded-full bg-neutral-100 px-3 py-1 text-neutral-700 hover:bg-neutral-200"
      }
    >
      {children}
    </a>
  );
}

export default async function FeedPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const { db } = getDb();
  const filter = filterSchema.parse(await searchParams);
  const items = await listItems(db, user.id, {
    limit: 50,
    para: filter.folder,
    kind: filter.kind,
  });
  const counts = await countItemsByPara(db, user.id);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const upcoming = await listUpcomingReminders(db, user.id, 5);
  const tags = await listTagsForItems(
    db,
    user.id,
    items.map((i) => i.id),
  );
  if (total === 0) {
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
      <nav aria-label="Папки" className="flex flex-wrap gap-2 text-sm">
        <Chip href={feedHref({ kind: filter.kind })} active={!filter.folder}>
          Все {total}
        </Chip>
        {schema.paraEnum.enumValues.map((para) => (
          <Chip
            key={para}
            href={feedHref({ folder: para, kind: filter.kind })}
            active={filter.folder === para}
          >
            {PARA_LABEL[para]} {counts[para] ?? 0}
          </Chip>
        ))}
      </nav>
      <nav aria-label="Тип" className="flex flex-wrap gap-2 text-xs">
        <Chip href={feedHref({ folder: filter.folder })} active={!filter.kind}>
          Любой тип
        </Chip>
        {schema.itemKindEnum.enumValues.map((kind) => (
          <Chip
            key={kind}
            href={feedHref({ folder: filter.folder, kind })}
            active={filter.kind === kind}
          >
            {KIND_LABEL[kind]}
          </Chip>
        ))}
      </nav>
      {items.length === 0 && <p className="text-sm text-neutral-500">Здесь пока пусто.</p>}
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
