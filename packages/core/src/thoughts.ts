import type { AiProvider } from "@recall/ai";
import { z } from "zod";

import { PROFILE_RULE, profileBlock } from "./profile";
import { DATA_RULE, fence, neutralize } from "./untrusted";

export const RELATIONS = ["develops", "contradicts", "example", "similar"] as const;
export type Relation = (typeof RELATIONS)[number];

/** How many thoughts one record may give at most; more turns into noise. */
export const MAX_THOUGHTS = 3;
/** Long articles are cut; the start of a text carries most of its ideas. */
const MAX_INPUT_CHARS = 14_000;

export const extractionSchema = z.object({
  thoughts: z
    .array(
      z.object({
        title: z.string().min(1).max(200),
        body: z.string().min(1).max(900),
        quote: z.string().max(500).nullable(),
        links: z
          .array(
            z.object({
              ref: z.number().int().min(1).max(20),
              relation: z.enum([...RELATIONS, "duplicate"]),
            }),
          )
          .max(3),
      }),
    )
    .max(5),
});

export interface KnownThought {
  id: string;
  title: string;
  body: string;
}

export interface ExtractedThought {
  title: string;
  body: string;
  quote: string | null;
  links: { thoughtId: string; relation: Relation }[];
}

const SYSTEM = `Ты помогаешь человеку вести личную базу мыслей (как Zettelkasten).
Из записи вытащи от 0 до ${MAX_THOUGHTS} самых ценных мыслей. Каждая мысль:
- title: одна идея, сформулированная как утверждение, до 90 символов, например «Онбординг важнее новых фич в первую неделю». Не тема («Про онбординг»), а вывод;
- body: 1–3 коротких предложения: суть и почему это важно или как применить. Понятно без исходника, без «автор считает», «в статье»;
- quote: короткая точная цитата из записи, которая подтверждает мысль, или null;
- links: если мысль связана с уже известными мыслями человека (список ниже, по номерам), укажи номер и связь: develops (развивает), contradicts (спорит), example (пример к ней), similar (о том же), duplicate (та же мысль другими словами). Только явные связи, иначе пустой список.
Правила:
- пиши по-русски, даже если запись на другом языке;
- лучше меньше, но сильнее: банальности, новости без вывода, рекламу и общие слова не бери;
- для задач, списков покупок, напоминаний и заметок о встречах верни пустой список;
- если это собственная заметка человека, верни одну мысль, сохрани его голос и смысл, ничего не добавляй;
- не повторяй мысль, которая уже есть в списке известных: для неё ставь duplicate.
${PROFILE_RULE} Формулируй мысль так, чтобы она была полезна именно этому человеку.
${DATA_RULE}`;

/** Proposes the record's thoughts and their links to thoughts the person already has. */
export async function extractThoughts(
  ai: AiProvider,
  input: {
    userId: string;
    title: string | null;
    text: string;
    own: boolean;
    known: KnownThought[];
    profile?: string | null | undefined;
  },
): Promise<ExtractedThought[]> {
  const known = input.known.slice(0, 20);
  const prompt = [
    profileBlock(input.profile),
    input.own ? "Это собственная заметка человека." : "Это материал, который человек сохранил.",
    input.title ? `Заголовок: ${input.title}` : null,
    known.length
      ? `Известные мысли человека:\n${neutralize(known.map((k, i) => `${i + 1}. ${k.title} — ${k.body}`).join("\n"))}`
      : "Известных мыслей по теме пока нет.",
    fence("record", input.text.slice(0, MAX_INPUT_CHARS)),
  ]
    .filter(Boolean)
    .join("\n\n");
  const result = await ai.generateObject({
    tier: "fast",
    purpose: "extract_thoughts",
    userId: input.userId,
    system: SYSTEM,
    prompt,
    schema: extractionSchema,
    maxTokens: 2_000,
  });
  const out: ExtractedThought[] = [];
  for (const t of result.thoughts) {
    if (t.links.some((l) => l.relation === "duplicate" && known[l.ref - 1])) continue;
    const links = new Map<string, Relation>();
    for (const l of t.links) {
      const target = known[l.ref - 1];
      if (target && l.relation !== "duplicate") links.set(target.id, l.relation);
    }
    out.push({
      title: t.title.trim(),
      body: t.body.trim(),
      quote: t.quote?.trim() || null,
      links: [...links].map(([thoughtId, relation]) => ({ thoughtId, relation })),
    });
    if (out.length === (input.own ? 1 : MAX_THOUGHTS)) break;
  }
  return out;
}

/** Text that represents a thought in embeddings. */
export function thoughtEmbeddingInput(t: { title: string; body: string }): string {
  return `${t.title}\n${t.body}`;
}
