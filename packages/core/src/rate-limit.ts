import { countAiCalls, type Database } from "@recall/db";

const HOUR_MS = 3_600_000;

/**
 * Per-user caps on the AI calls a person can trigger directly. Counted from `ai_calls`, so the
 * limit holds across the web and the bot and survives restarts. Background processing of saved
 * records is not limited here.
 */
export const AI_LIMITS = {
  chat: { purposes: ["chat_answer"], max: 30, windowMs: HOUR_MS },
  search: { purposes: ["search_query"], max: 120, windowMs: HOUR_MS },
} as const;

export type LimitKind = keyof typeof AI_LIMITS;

export type LimitResult = { ok: true } | { ok: false; retryAfterMinutes: number };

export async function checkAiLimit(
  db: Database,
  userId: string,
  kind: LimitKind,
  now = new Date(),
): Promise<LimitResult> {
  const { purposes, max, windowMs } = AI_LIMITS[kind];
  const { count, oldest } = await countAiCalls(
    db,
    userId,
    [...purposes],
    new Date(now.getTime() - windowMs),
  );
  if (count < max) return { ok: true };
  const freesAt = (oldest?.getTime() ?? now.getTime()) + windowMs;
  return {
    ok: false,
    retryAfterMinutes: Math.max(1, Math.ceil((freesAt - now.getTime()) / 60_000)),
  };
}

/** «Слишком много вопросов…» with the wait in minutes, for both the web and the bot. */
export function limitMessage(kind: LimitKind, retryAfterMinutes: number): string {
  const what = kind === "chat" ? "вопросов" : "поисков";
  return `Слишком много ${what} за час. Попробуйте через ${retryAfterMinutes} мин.`;
}
