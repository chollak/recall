import { countItemsByPara, listItems, listTagsForItems, schema } from "@recall/db";
import { z } from "zod";
import { KIND_LABEL, PARA_LABEL } from "@/server/item-view";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { ItemCard } from "../item-card";

export const metadata = { title: "Библиотека · Recall" };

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

const chipRow =
  "-mx-4 flex gap-2 overflow-x-auto overscroll-x-contain px-4 text-sm [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0";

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
  return query ? `/library?${query}` : "/library";
}

/** A filter link; `quiet` chips (the type filter) sit one step below the folder chips. */
function Chip({
  href,
  active,
  quiet = false,
  children,
}: {
  href: string;
  active: boolean;
  quiet?: boolean;
  children: React.ReactNode;
}) {
  if (quiet) {
    return (
      <a
        href={href}
        aria-current={active ? "page" : undefined}
        className={`shrink-0 rounded-full border px-3 py-1 transition-colors ${
          active
            ? "border-neutral-900 text-neutral-900"
            : "border-neutral-200 text-neutral-600 hover:border-neutral-300"
        }`}
      >
        {children}
      </a>
    );
  }
  return (
    <a
      href={href}
      aria-current={active ? "page" : undefined}
      className={
        active
          ? "shrink-0 rounded-full bg-neutral-900 px-3 py-1.5 text-white"
          : "shrink-0 rounded-full bg-neutral-100 px-3 py-1.5 text-neutral-700 transition-colors hover:bg-neutral-200"
      }
    >
      {children}
    </a>
  );
}

export default async function LibraryPage({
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
  const tags = await listTagsForItems(
    db,
    user.id,
    items.map((i) => i.id),
  );
  if (total === 0) {
    return (
      <div className="rounded-xl border border-dashed border-neutral-300 p-8 text-center">
        <h1 className="text-xl font-semibold text-neutral-900">Здесь появятся ваши записи</h1>
        <p className="mt-2 text-neutral-600">
          Перешлите боту ссылку, заметку или голосовое, и запись появится в ленте.
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold text-neutral-900">Библиотека</h1>
      {/* One scrolling row per filter on phones, so the records start above the fold. */}
      <nav aria-label="Папки" className={chipRow}>
        <Chip href={feedHref({ kind: filter.kind })} active={!filter.folder}>
          Все <span className="tabular-nums opacity-60">{total}</span>
        </Chip>
        {schema.paraEnum.enumValues.map((para) => (
          <Chip
            key={para}
            href={feedHref({ folder: para, kind: filter.kind })}
            active={filter.folder === para}
          >
            {PARA_LABEL[para]} <span className="tabular-nums opacity-60">{counts[para] ?? 0}</span>
          </Chip>
        ))}
      </nav>
      <nav aria-label="Тип" className={`${chipRow} -mt-1`}>
        <Chip href={feedHref({ folder: filter.folder })} active={!filter.kind} quiet>
          Любой тип
        </Chip>
        {schema.itemKindEnum.enumValues.map((kind) => (
          <Chip
            key={kind}
            href={feedHref({ folder: filter.folder, kind })}
            active={filter.kind === kind}
            quiet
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
