import type { AiProvider } from "@recall/ai";
import { z } from "zod";

import { localToUtc } from "./time";
import { DATA_RULE, neutralize } from "./untrusted";

/** The digest goes out on Sunday from this local hour. */
export const DIGEST_HOUR = 19;

/**
 * When it is Sunday evening for the user, the week the digest covers: from Monday 00:00
 * local time to `now`. Any other time returns null.
 */
export function dueDigestWeek(now: Date, timeZone: string): { from: Date; to: Date } | null {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  if (get("weekday") !== "Sun" || Number(get("hour")) < DIGEST_HOUR) return null;
  const monday = new Date(
    Date.UTC(Number(get("year")), Number(get("month")) - 1, Number(get("day")) - 6),
  );
  const from = localToUtc(`${monday.toISOString().slice(0, 10)}T00:00`, timeZone);
  return from ? { from, to: now } : null;
}

export const digestSchema = z.object({
  intro: z.string().min(1).max(400),
  themes: z
    .array(
      z.object({
        title: z.string().min(1).max(80),
        insight: z.string().min(1).max(400),
        /** Numbers of the records from the prompt. */
        records: z.array(z.number().int()).max(10),
      }),
    )
    .max(5),
  next_step: z.string().max(300).nullable(),
});

export interface DigestInputItem {
  title: string | null;
  summary: string | null;
  kind: string | null;
}

const SYSTEM = `Ты пишешь еженедельный дайджест личной базы знаний пользователя.
Тебе дают записи за неделю, пронумерованные <record n>.
Верни:
- intro: одно-два предложения, чем была занята неделя;
- themes: 2–5 тем, в которые складываются записи; для каждой короткий заголовок, вывод или связь, которую пользователь мог не заметить (не пересказ), и номера записей;
- next_step: одно конкретное действие на следующую неделю по незакрытым задачам или идеям, или null.
Пиши по-русски, коротко, на «ты», без воды и без эмодзи.
${DATA_RULE}`;

const TITLES_PER_THEME = 3;

/** A plain-text weekly digest for Telegram, on the smart tier. */
export async function composeDigest(
  ai: AiProvider,
  input: { userId: string; items: DigestInputItem[] },
): Promise<string> {
  const prompt = input.items
    .map((item, i) =>
      [
        `<record ${i + 1}>`,
        item.kind ? `Тип: ${item.kind}` : null,
        `Заголовок: ${neutralize(item.title ?? "без названия")}`,
        item.summary ? `Суть: ${neutralize(item.summary)}` : null,
        "</record>",
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
  const result = await ai.generateObject({
    tier: "smart",
    purpose: "weekly_digest",
    userId: input.userId,
    system: SYSTEM,
    prompt,
    schema: digestSchema,
    maxTokens: 3_000,
  });

  const lines = [`🗓 Итоги недели · записей: ${input.items.length}`, "", result.intro.trim()];
  for (const theme of result.themes) {
    const titles = theme.records
      .map((n) => input.items[n - 1]?.title)
      .filter((t): t is string => Boolean(t))
      .slice(0, TITLES_PER_THEME);
    lines.push("", `• ${theme.title.trim()}: ${theme.insight.trim()}`);
    if (titles.length) lines.push(`  (${titles.join("; ")})`);
  }
  if (result.next_step?.trim()) lines.push("", `👉 ${result.next_step.trim()}`);
  return lines.join("\n");
}
