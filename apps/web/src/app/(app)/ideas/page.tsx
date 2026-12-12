import { countThoughts, listThoughts } from "@recall/db";
import { z } from "zod";
import { plural } from "@/server/plural";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { Icon } from "../icons";
import { IdeasTabs } from "./ideas-tabs";
import { ThoughtCard } from "./thought-card";

export const metadata = { title: "Идеи · Recall" };

const paramsSchema = z.object({
  q: z.string().max(200).optional().catch(undefined),
  show: z.enum(["kept", "dismissed"]).optional().catch(undefined),
});

export default async function IdeasPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const { db } = getDb();
  const { q, show = "kept" } = paramsSchema.parse(await searchParams);
  const [thoughts, counts] = await Promise.all([
    listThoughts(db, user.id, { status: show, query: q, limit: 200 }),
    countThoughts(db, user.id),
  ]);
  const tab = (value: "kept" | "dismissed", label: string, n: number) => (
    <a
      href={value === "kept" ? "/ideas" : `/ideas?show=${value}`}
      aria-current={show === value ? "page" : undefined}
      className={`rounded-full px-3 py-1.5 text-sm ${
        show === value
          ? "bg-neutral-900 font-medium text-white"
          : "text-neutral-600 hover:bg-neutral-100"
      }`}
    >
      {label} <span className="tabular-nums opacity-60">{n}</span>
    </a>
  );

  return (
    <div className="flex flex-col gap-5">
      <IdeasTabs current="thoughts" />
      <div>
        <h1 className="text-2xl font-semibold text-neutral-900">Идеи</h1>
        <p className="mt-1 text-sm text-neutral-500">
          Короткие мысли из всего, что вы сохранили. Каждая — одна идея своими словами.
        </p>
      </div>

      <form action="/ideas" className="relative flex">
        {show !== "kept" && <input type="hidden" name="show" value={show} />}
        <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-neutral-400">
          <Icon name="search" />
        </span>
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Найти мысль…"
          aria-label="Найти мысль"
          autoComplete="off"
          className="min-w-0 flex-1 rounded-xl border border-neutral-300 bg-white py-2.5 pr-4 pl-10 text-base focus:border-neutral-500"
        />
      </form>

      <nav className="flex gap-1" aria-label="Какие мысли показать">
        {tab("kept", "Мои", counts.kept)}
        {tab("dismissed", "Пропущенные", counts.dismissed)}
      </nav>

      {counts.proposed > 0 && show === "kept" && !q && (
        <a
          href="/"
          className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900 hover:bg-amber-100"
        >
          {counts.proposed}{" "}
          {plural(counts.proposed, ["новая мысль ждёт", "новые мысли ждут", "новых мыслей ждут"])}{" "}
          вашего решения →
        </a>
      )}

      {thoughts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-neutral-300 p-8 text-center text-neutral-600">
          {q
            ? "Ничего не нашлось. Попробуйте другое слово."
            : show === "kept"
              ? "Здесь соберутся мысли, которые вы взяли. Пришлите боту статью, и он предложит первые."
              : "Пропущенных мыслей нет."}
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {thoughts.map((t) => (
            <ThoughtCard key={t.id} thought={t} timezone={user.timezone} />
          ))}
        </ul>
      )}
    </div>
  );
}
