import type { AiProvider } from "@recall/ai";
import { z } from "zod";

import { PROFILE_RULE, profileBlock } from "./profile";
import { DATA_RULE, neutralize } from "./untrusted";

/** The brief goes out from the user's brief hour until this many hours later (e.g. 9:00–11:59). */
const SEND_WINDOW_HOURS = 3;

/** Local calendar day "YYYY-MM-DD" and hour (0–23) in `timeZone`. */
export function localClock(now: Date, timeZone: string): { day: string; hour: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

/** The local day whose brief is due now, or null outside the morning window. */
export function dueBriefDay(now: Date, timeZone: string, briefHour: number): string | null {
  const { day, hour } = localClock(now, timeZone);
  return hour >= briefHour && hour < briefHour + SEND_WINDOW_HOURS ? day : null;
}

export interface BriefThought {
  title: string;
  body: string;
  userTake: string | null;
  createdAt: Date;
  source: { title: string | null };
}

const questionSchema = z.object({ question: z.string().min(1).max(300) });

const SYSTEM = `Ты помогаешь человеку думать над его собственными мыслями.
По списку его мыслей задай один короткий вопрос (до 200 символов), который заставит применить их к своей жизни или работе сегодня.
Конкретно, без пафоса и без «как вы думаете». На «ты» не переходи, обращайся на «вы». Пиши по-русски.
${PROFILE_RULE}
${DATA_RULE}`;

/** One reflective question about today's thoughts; null when AI fails (the brief goes out anyway). */
export async function briefQuestion(
  ai: AiProvider,
  input: { userId: string; thoughts: BriefThought[]; profile?: string | null | undefined },
): Promise<string | null> {
  if (input.thoughts.length === 0) return null;
  try {
    const result = await ai.generateObject({
      tier: "fast",
      purpose: "brief_question",
      userId: input.userId,
      system: SYSTEM,
      prompt: [
        profileBlock(input.profile),
        neutralize(input.thoughts.map((t, i) => `${i + 1}. ${t.title} — ${t.body}`).join("\n")),
      ]
        .filter(Boolean)
        .join("\n\n"),
      schema: questionSchema,
      maxTokens: 300,
    });
    return result.question.trim();
  } catch {
    return null;
  }
}

export interface UpcomingBirthday {
  name: string;
  relationToMe: string | null;
  /** 0 = today. */
  inDays: number;
  /** Age they turn, when the year is known. */
  turns: number | null;
}

/** Birthdays from `today` ("YYYY-MM-DD") within `days`, soonest first. */
export function upcomingBirthdays(
  people: { name: string; birthday: string; relationToMe: string | null }[],
  today: string,
  days = 7,
): UpcomingBirthday[] {
  const [y, m, d] = today.split("-").map(Number);
  const start = Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1);
  const out: UpcomingBirthday[] = [];
  for (const p of people) {
    const match = p.birthday.match(/^(\d{4}|-)-?(\d{2})-(\d{2})$/);
    if (!match) continue;
    const month = Number(match[2]);
    const day = Number(match[3]);
    for (const year of [y ?? 0, (y ?? 0) + 1]) {
      const inDays = Math.round((Date.UTC(year, month - 1, day) - start) / 86_400_000);
      if (inDays >= 0 && inDays <= days) {
        const born = /^\d{4}$/.test(match[1] ?? "") ? Number(match[1]) : null;
        out.push({
          name: p.name,
          relationToMe: p.relationToMe,
          inDays,
          turns: born ? year - born : null,
        });
        break;
      }
    }
  }
  return out.sort((a, b) => a.inDays - b.inDays || a.name.localeCompare(b.name));
}

function birthdayLine(b: UpcomingBirthday): string {
  const who = b.relationToMe ? `${b.name} (${b.relationToMe})` : b.name;
  const when = b.inDays === 0 ? "сегодня" : b.inDays === 1 ? "завтра" : `через ${b.inDays} дн.`;
  return `— ${when}: ${who}${b.turns ? `, ${b.turns}` : ""}`;
}

/** Plain text (no parse mode) of the morning brief. */
export function composeBrief(input: {
  thoughts: BriefThought[];
  question: string | null;
  pending: number;
  timeZone: string;
  birthdays?: UpcomingBirthday[] | undefined;
}): string {
  const date = new Intl.DateTimeFormat("ru-RU", {
    timeZone: input.timeZone,
    day: "numeric",
    month: "short",
  });
  const parts: string[] = [];
  if (input.thoughts.length > 0) {
    parts.push(
      input.thoughts.length === 1
        ? "☀️ Доброе утро! Одна ваша мысль, к которой стоит вернуться:"
        : `☀️ Доброе утро! ${input.thoughts.length} ваши мысли, к которым стоит вернуться:`,
    );
    input.thoughts.forEach((t, i) => {
      const from = t.source.title ? `из «${t.source.title}», ` : "";
      const lines = [`${i + 1}. ${t.title}`, t.body];
      if (t.userTake) lines.push(`Вы тогда сказали: ${t.userTake}`);
      lines.push(`(${from}${date.format(t.createdAt)})`);
      parts.push(lines.join("\n"));
    });
  } else {
    parts.push("☀️ Доброе утро!");
  }
  if (input.birthdays?.length)
    parts.push(`🎂 Дни рождения:\n${input.birthdays.map(birthdayLine).join("\n")}`);
  if (input.question)
    parts.push(
      `🤔 Вопрос дня: ${input.question}\nОтветьте текстом или голосом, сохраню как заметку.`,
    );
  if (input.pending > 0)
    parts.push(
      `📥 Ещё ${input.pending} ${plural(input.pending)} ждут решения: раздел «Сегодня» в веб-версии.`,
    );
  return parts.join("\n\n");
}

function plural(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return "мысль";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "мысли";
  return "мыслей";
}
