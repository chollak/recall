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
import { updateReminder } from "./reminder-actions";

const reminderButton = "rounded border border-amber-300 bg-white/60 px-1.5 py-0.5 hover:bg-white";

const filterSchema = z.object({
  folder: z.enum(schema.paraEnum.enumValues).optional().catch(undefined),
  kind: z.enum(schema.itemKindEnum.enumValues).optional().catch(undefined),
  /** Feed page cursor: `<createdAt ISO>_<item id>` of the last item shown. */
  before: z
    .string()
    .regex(/^[^_]+_[0-9a-f-]{36}$/)
    .optional()
    .catch(undefined),
});

type Filter = Omit<z.infer<typeof filterSchema>, "before"> & { before?: string | undefined };

const PAGE_SIZE = 50;

function parseCursor(before: string | undefined) {
  if (!before) return undefined;
  const [at, id] = before.split("_");
  const createdAt = new Date(at ?? "");
  return id && !Number.isNaN(createdAt.getTime()) ? { createdAt, id } : undefined;
}

function feedHref(filter: Filter): string {
  const params = new URLSearchParams();
  if (filter.folder) params.set("folder", filter.folder);
  if (filter.kind) params.set("kind", filter.kind);
  if (filter.before) params.set("before", filter.before);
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
    limit: PAGE_SIZE,
    para: filter.folder,
    kind: filter.kind,
    after: parseCursor(filter.before),
  });
  const last = items.at(-1);
  const nextHref =
    items.length === PAGE_SIZE && last
      ? feedHref({
          folder: filter.folder,
          kind: filter.kind,
          before: `${last.createdAt.toISOString()}_${last.id}`,
        })
      : null;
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
              <li key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>
                  {r.remindAt.toLocaleString("ru-RU", {
                    timeZone: user.timezone,
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                  {" · "}
                  <a href={`/items/${r.itemId}`} className="hover:underline">
                    {r.title ?? "запись"}
                  </a>
                </span>
                <form action={updateReminder} className="flex gap-1 text-xs">
                  <input type="hidden" name="reminderId" value={r.id} />
                  <input type="hidden" name="remindAt" value={r.remindAt.getTime()} />
                  <button type="submit" name="action" value="done" className={reminderButton}>
                    Готово
                  </button>
                  <button type="submit" name="action" value="tomorrow" className={reminderButton}>
                    +1 день
                  </button>
                  <button type="submit" name="action" value="cancel" className={reminderButton}>
                    Отменить
                  </button>
                </form>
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
      {nextHref && (
        <a
          href={nextHref}
          className="self-center rounded-lg border border-neutral-300 px-4 py-2 text-sm text-neutral-700 hover:bg-neutral-100"
        >
          Показать ещё
        </a>
      )}
    </div>
  );
}
