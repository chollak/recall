import { type ItemFilter, schema } from "@recall/db";
import { z } from "zod";

export const PERIOD_LABEL = {
  week: "За неделю",
  month: "За месяц",
  year: "За год",
} as const;

const PERIOD_DAYS: Record<keyof typeof PERIOD_LABEL, number> = { week: 7, month: 30, year: 365 };

const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);

/** Bad values fall back to "no filter" instead of an error page. */
const searchParamsSchema = z.object({
  q: z.preprocess(first, z.string().trim().max(300).optional().catch(undefined)),
  type: z.preprocess(first, z.enum(schema.itemTypeEnum.enumValues).optional().catch(undefined)),
  kind: z.preprocess(first, z.enum(schema.itemKindEnum.enumValues).optional().catch(undefined)),
  tag: z.preprocess(first, z.string().trim().toLowerCase().max(60).optional().catch(undefined)),
  period: z.preprocess(
    first,
    z
      .enum(Object.keys(PERIOD_LABEL) as [keyof typeof PERIOD_LABEL])
      .optional()
      .catch(undefined),
  ),
});

export type SearchParams = z.infer<typeof searchParamsSchema>;

export function parseSearchParams(raw: Record<string, unknown>): SearchParams {
  const parsed = searchParamsSchema.parse(raw);
  return { ...parsed, q: parsed.q || undefined, tag: parsed.tag || undefined };
}

export function toItemFilter(params: SearchParams, now = new Date()): ItemFilter {
  return {
    type: params.type,
    kind: params.kind,
    tag: params.tag,
    since: params.period
      ? new Date(now.getTime() - PERIOD_DAYS[params.period] * 86_400_000)
      : undefined,
  };
}

export const hasFilter = (p: SearchParams) => Boolean(p.type || p.kind || p.tag || p.period);

export function searchHref(params: SearchParams): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  const s = query.toString();
  return s ? `/search?${s}` : "/search";
}
