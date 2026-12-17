import type { TopicLintStats } from "@recall/db";

/** Pages untouched this long are worth a look; same as go/internal/digest.StaleDays. */
export const STALE_DAYS = 30;

export interface PageHealth {
  /** Share of pages with nothing to check, 0–100. */
  score: number;
  checks: { title: string; hint: string; pages: { id: string; title: string }[] }[];
}

/**
 * The state of the pages in one number plus what to look at, from the same checks as the
 * weekly digest (contradictions, long untouched, built from one thought). No AI involved.
 */
export function pageHealth(stats: TopicLintStats, total: number, show = 3): PageHealth {
  const flagged = new Set(
    [...stats.contradictions, ...stats.stale, ...stats.thin].map((p) => p.id),
  );
  const score = total === 0 ? 100 : Math.round((100 * (total - flagged.size)) / total);
  const checks = [
    {
      title: "Противоречия",
      hint: "Источники говорят разное. Откройте и решите, кто прав.",
      pages: stats.contradictions,
    },
    {
      title: `Не обновлялись больше ${STALE_DAYS} дней`,
      hint: "Ещё актуально? Пришлите что-то новое по теме, и страница обновится.",
      pages: stats.stale,
    },
    {
      title: "Из одной мысли",
      hint: "Тонкие страницы без ссылок. Со временем дорастут или их стоит забыть.",
      pages: stats.thin,
    },
  ]
    .filter((c) => c.pages.length > 0)
    .map((c) => ({ ...c, pages: c.pages.slice(0, show).map(({ id, title }) => ({ id, title })) }));
  return { score, checks };
}
