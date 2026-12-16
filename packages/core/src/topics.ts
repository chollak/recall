import type { AiProvider } from "@recall/ai";
import { z } from "zod";

import { DATA_RULE, fence, neutralize } from "./untrusted";

/** How many pages one record may touch; more spreads a single idea too thin. */
export const MAX_TOPICS_PER_RECORD = 3;
/** Past this length a page asks the model to move a subtopic onto its own page. */
export const SPLIT_AT_CHARS = 7_000;
/** A rewrite may not drop more than this share of the old text, unless it split a part out. */
const MAX_SHRINK = 0.4;

export interface SourceThought {
  title: string;
  body: string;
  userTake: string | null;
}

export interface CandidateTopic {
  id: string;
  title: string;
  summary: string;
}

export const routingSchema = z.object({
  updates: z
    .array(
      z.object({
        /** Number of an existing page from the list, or null for a new page. */
        page: z.number().int().min(1).max(40).nullable(),
        newTitle: z.string().max(80).nullable(),
        newSummary: z.string().max(240).nullable(),
        /** For a new page: the existing page it belongs under, or null for a top-level page. */
        parent: z.number().int().min(1).max(40).nullable(),
        thoughts: z.array(z.number().int().min(1).max(10)).min(1).max(10),
      }),
    )
    .max(6),
});

export type TopicPlan =
  | { kind: "existing"; topicId: string; thoughts: number[] }
  | {
      kind: "new";
      title: string;
      summary: string;
      parentId: string | null;
      thoughts: number[];
    };

const ROUTE_SYSTEM = `Ты ведёшь личную вики человека: страницы тем, в которые складываются его мысли.
Тебе дают новые мысли (по номерам) и список существующих страниц (по номерам).
Реши, в какие 1–${MAX_TOPICS_PER_RECORD} страницы дописать эти мысли.
- Предпочитай существующие страницы. Новую страницу заводи, только если ни одна не подходит.
- Название новой страницы — короткое имя темы, 1–4 слова, с большой буквы, например «Service-credit», «Вторые мозги», «Маркетинг». Не утверждение и не предложение.
- Если новая тема — часть существующей большой темы, укажи её в parent.
- newSummary — одно предложение, о чём страница.
- Для существующей страницы newTitle, newSummary и parent — null.
- Мысль может попасть в несколько страниц, но только если она действительно важна для каждой.
- Бытовые мелочи без темы никуда не дописывай: верни пустой список.
${DATA_RULE}`;

/** Decides which pages a record's thoughts belong to, existing or new. */
export async function routeThoughts(
  ai: AiProvider,
  input: { userId: string; thoughts: SourceThought[]; candidates: CandidateTopic[] },
): Promise<TopicPlan[]> {
  const candidates = input.candidates.slice(0, 40);
  const thoughts = input.thoughts.slice(0, 10);
  const prompt = [
    `Новые мысли:\n${neutralize(thoughts.map((t, i) => `${i + 1}. ${t.title} — ${t.body}`).join("\n"))}`,
    candidates.length
      ? `Существующие страницы:\n${candidates
          .map((c, i) => `${i + 1}. ${c.title}${c.summary ? ` — ${c.summary}` : ""}`)
          .join("\n")}`
      : "Страниц пока нет.",
  ].join("\n\n");
  const result = await ai.generateObject({
    tier: "fast",
    purpose: "route_topics",
    userId: input.userId,
    system: ROUTE_SYSTEM,
    prompt,
    schema: routingSchema,
    maxTokens: 800,
  });
  const plans: TopicPlan[] = [];
  const seen = new Set<string>();
  for (const u of result.updates) {
    const nums = [...new Set(u.thoughts)].filter((n) => n <= thoughts.length);
    if (nums.length === 0) continue;
    const existing = u.page ? candidates[u.page - 1] : undefined;
    if (existing) {
      if (seen.has(existing.id)) continue;
      seen.add(existing.id);
      plans.push({ kind: "existing", topicId: existing.id, thoughts: nums });
    } else {
      const title = cleanTitle(u.newTitle ?? "");
      if (!title || seen.has(title.toLowerCase())) continue;
      seen.add(title.toLowerCase());
      plans.push({
        kind: "new",
        title,
        summary: u.newSummary?.trim() ?? "",
        parentId: (u.parent ? candidates[u.parent - 1]?.id : undefined) ?? null,
        thoughts: nums,
      });
    }
    if (plans.length === MAX_TOPICS_PER_RECORD) break;
  }
  return plans;
}

/** A page title must work as a `[[link]]` and a file name. */
export function cleanTitle(title: string): string {
  return title
    .replace(/[[\]#|^\\/:*?"<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

export const rewriteSchema = z.object({
  summary: z.string().min(1).max(240),
  body: z.string().min(1).max(20_000),
  split: z
    .object({
      title: z.string().min(1).max(80),
      summary: z.string().min(1).max(240),
      body: z.string().min(1).max(20_000),
    })
    .nullable(),
});
export type TopicRewrite = z.infer<typeof rewriteSchema>;

const REWRITE_SYSTEM = `Ты ведёшь страницу личной вики человека в Markdown. Тебе дают текущий текст страницы и новые мысли с номерами источников.
Впиши новые мысли в страницу:
- Дописывай и уточняй, а не переписывай с нуля. Всё ценное из текущего текста сохрани.
- Структура: короткое введение в 1–2 предложения, дальше разделы «## …» по подтемам. Списки и короткие абзацы. Без заголовка «# …» в начале: название страницы показывается отдельно.
- Каждый факт или вывод из мысли помечай номером источника в квадратных скобках: [3]. Номера уже стоящих ссылок не меняй и не придумывай новых номеров.
- Если новая мысль спорит с тем, что уже написано, не стирай старое: добавь «⚠️ Противоречие:» с обоими вариантами и их источниками.
- Мнение человека (его take) — самое ценное, выделяй его как «Моё мнение: …».
- На другие страницы ссылайся как [[Название]], только на страницы из списка.
- summary — одно предложение, о чём страница сейчас.
- Если текст длиннее ${SPLIT_AT_CHARS} символов, вынеси самую большую подтему в split: её название, summary и полный текст с теми же номерами источников, а в основной странице оставь 1–2 предложения и ссылку [[Название подтемы]]. Иначе split = null.
- Пиши по-русски, сжато, без воды и без «в статье говорится».
${DATA_RULE}`;

/** Writes new thoughts into a page, keeping what is there. */
export async function rewriteTopic(
  ai: AiProvider,
  input: {
    userId: string;
    title: string;
    summary: string;
    body: string;
    sources: (SourceThought & { ref: number })[];
    otherTitles: string[];
  },
): Promise<TopicRewrite> {
  const prompt = [
    `Страница: ${input.title}`,
    input.summary ? `О чём: ${input.summary}` : null,
    fence("page", input.body || "(пока пусто)"),
    `Новые мысли:\n${neutralize(
      input.sources
        .map(
          (s) =>
            `[${s.ref}] ${s.title} — ${s.body}${s.userTake ? `\n    Мнение человека: ${s.userTake}` : ""}`,
        )
        .join("\n"),
    )}`,
    input.otherTitles.length
      ? `Другие страницы: ${input.otherTitles.slice(0, 60).join("; ")}`
      : "Других страниц пока нет.",
  ]
    .filter(Boolean)
    .join("\n\n");
  const result = await ai.generateObject({
    tier: "fast",
    purpose: "write_topic",
    userId: input.userId,
    system: REWRITE_SYSTEM,
    prompt,
    schema: rewriteSchema,
    maxTokens: 6_000,
  });
  return {
    summary: result.summary.trim(),
    body: stripLeadingHeading(result.body.trim()),
    split: result.split
      ? {
          title: cleanTitle(result.split.title),
          summary: result.split.summary.trim(),
          body: stripLeadingHeading(result.split.body.trim()),
        }
      : null,
  };
}

function stripLeadingHeading(body: string): string {
  return body.replace(/^#\s+[^\n]*\n+/, "");
}

/** True when a rewrite threw away too much of the old page (and moved nothing out). */
export function lostTooMuch(oldBody: string, rewrite: TopicRewrite): boolean {
  if (rewrite.split || oldBody.length < 400) return false;
  return rewrite.body.length < oldBody.length * (1 - MAX_SHRINK);
}

/** Titles linked with `[[Title]]` or `[[Title|label]]`. */
export function wikiLinks(body: string): string[] {
  const out = new Set<string>();
  for (const m of body.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) {
    const title = m[1]?.trim();
    if (title) out.add(title);
  }
  return [...out];
}

/** Citation numbers used in a text: `[3]`, also `[3, 5]`. Wiki links are not citations. */
export function citedRefs(body: string): number[] {
  const out = new Set<number>();
  for (const m of body.matchAll(/(?<!\[)\[(\d+(?:\s*,\s*\d+)*)\](?!\])/g))
    for (const n of (m[1] ?? "").split(",")) out.add(Number(n.trim()));
  return [...out].sort((a, b) => a - b);
}

/** Rewrites citation numbers by `map`; numbers missing from it are dropped. */
export function renumberCitations(body: string, map: Map<number, number>): string {
  return body.replace(/(?<!\[)\[(\d+(?:\s*,\s*\d+)*)\](?!\])/g, (_, list: string) => {
    const nums = list
      .split(",")
      .map((n) => map.get(Number(n.trim())))
      .filter((n): n is number => n !== undefined);
    return nums.length ? `[${nums.join(", ")}]` : "";
  });
}

/** Text that represents a page in embeddings. */
export function topicEmbeddingInput(t: { title: string; summary: string }): string {
  return `${t.title}\n${t.summary}`;
}
