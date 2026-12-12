/** Pages untouched this long are worth a look in the weekly check. */
export const STALE_DAYS = 30;

export interface TopicLintInput {
  updated: { title: string; created: boolean }[];
  contradictions: { title: string }[];
  stale: { title: string; writtenAt: Date }[];
  thin: { title: string }[];
}

const quote = (xs: { title: string }[]) => xs.map((x) => `«${x.title}»`).join(", ");

/**
 * The weekly check of topic pages as plain text for Telegram: what grew, where sources
 * disagree, what went quiet and what never grew. Null when there is nothing to say.
 */
export function composeTopicLint(input: TopicLintInput, now: Date): string | null {
  const lines: string[] = [];
  const created = input.updated.filter((u) => u.created);
  const grown = input.updated.filter((u) => !u.created);
  if (grown.length) lines.push(`📈 Дописаны: ${quote(grown.slice(0, 5))}`);
  if (created.length) lines.push(`🌱 Новые темы: ${quote(created.slice(0, 5))}`);
  if (input.contradictions.length)
    lines.push(`⚠️ Есть противоречия, стоит решить, кто прав: ${quote(input.contradictions)}`);
  if (input.stale.length) {
    const days = (d: Date) => Math.floor((now.getTime() - d.getTime()) / 86_400_000);
    lines.push(
      `💤 Давно не обновлялись: ${input.stale.map((s) => `«${s.title}» (${days(s.writtenAt)} дн.)`).join(", ")}. Ещё актуально?`,
    );
  }
  if (input.thin.length)
    lines.push(
      `🌿 Тонкие темы из одной мысли: ${quote(input.thin)}. Добавить материал или забыть?`,
    );
  if (lines.length === 0) return null;
  return ["🧹 Проверка тем", "", ...lines].join("\n");
}
