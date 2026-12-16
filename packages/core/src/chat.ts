import type { AiProvider } from "@recall/ai";
import {
  type Database,
  findIntroPath,
  findSimilarThoughts,
  findSimilarTopics,
  getProfile,
  getTopic,
  listPeople,
} from "@recall/db";
import { z } from "zod";
import { PROFILE_RULE, profileBlock } from "./profile";
import { searchItems } from "./search";
import { DATA_RULE, fence } from "./untrusted";

const SOURCES_LIMIT = 8;
const SNIPPET_CHARS = 1_200;
/** People cards given to the model; a personal network rarely needs more for one question. */
const PEOPLE_LIMIT = 60;
/** Topic pages given to the model; each can be long. */
const TOPICS_LIMIT = 3;

export interface Citation {
  /** Number used in the answer text: [1], [2]… */
  n: number;
  itemId: string;
  title: string;
  url: string | null;
  /** The start of the passage the answer was built from, to show beside the citation. */
  quote?: string | undefined;
}

export interface ChatAnswer {
  answer: string;
  citations: Citation[];
  /** Sources that were retrieved but not cited: "more on this". */
  related?: Citation[] | undefined;
  /** Topic pages the answer was built from. */
  topics?: { id: string; title: string }[] | undefined;
}

const QUOTE_CHARS = 280;

/** First `QUOTE_CHARS` of a snippet, cut at a word, with an ellipsis when shortened. */
export function quoteOf(snippet: string): string {
  const text = snippet.replace(/\s+/g, " ").trim();
  if (text.length <= QUOTE_CHARS) return text;
  const cut = text.slice(0, QUOTE_CHARS);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > QUOTE_CHARS / 2 ? space : QUOTE_CHARS)}…`;
}

export const NOTHING_FOUND = "В вашей базе пока нет ничего об этом.";

const answerSchema = z.object({
  answer: z.string().min(1).max(4_000),
  /** Numbers of the sources the answer actually relies on. */
  used_sources: z.array(z.number().int().positive()).max(SOURCES_LIMIT),
  /** Labels (T1, T2…) of the topic pages the answer relies on. */
  used_topics: z.array(z.string().max(4)).max(TOPICS_LIMIT),
});

const SYSTEM_TOPICS = `- В блоке <topics> — конспекты тем, которые уже собраны из записей пользователя. Если вопрос про тему, отвечай в первую очередь по ним: это самое полное и проверенное. Номера [n] внутри конспектов относятся к самим конспектам, в ответ их не переноси. Метки тем (T1, T2…), на которые опирался, перечисли в used_topics.`;

const SYSTEM = `Ты отвечаешь на вопросы пользователя по его личной базе знаний.
Правила:
- Отвечай только на основе источников ниже. Если в них нет ответа, так и скажи одной фразой.
- После каждого утверждения ставь номер источника в квадратных скобках, например [2].
- Отвечай кратко, на языке вопроса. Без вступлений вроде «Согласно источникам».
- В блоке <people> — люди из базы: знает ли пользователь человека лично и цепочка знакомств к остальным. На вопросы «кто может познакомить / кто разбирается в X / к кому обратиться» отвечай по нему, называя людей по имени и цепочку. На людей номер источника не ставь.
- В блоке <thoughts> — выводы, которые пользователь уже сделал сам, и его мнения. Опирайся на них в первую очередь и говори «вы уже отмечали, что…». На мысли номер источника не ставь.
- Пиши простым текстом без Markdown: без **, #, таблиц. Списки — строками, начинающимися с «— ».
- ${DATA_RULE}
- ${PROFILE_RULE}
- В used_sources перечисли номера источников, на которые ты сослался.
${SYSTEM_TOPICS}`;

/**
 * The user's network as text for the model: one line per person with what the base knows
 * and, for people they don't know personally, the shortest intro chain. Null without people.
 */
export async function describePeople(db: Database, userId: string): Promise<string | null> {
  const everyone = (await listPeople(db, userId)).slice(0, PEOPLE_LIMIT);
  if (everyone.length === 0) return null;
  const lines = await Promise.all(
    everyone.map(async (p) => {
      const about = [p.notes, p.howMet && `познакомились: ${p.howMet}`, p.tags.join(", ")]
        .filter(Boolean)
        .join("; ");
      let reach = "знаком лично";
      if (!p.knownDirectly) {
        const path = await findIntroPath(db, userId, p.id);
        reach = path
          ? `через знакомых: ${path.map((s) => (s.relation ? `${s.name} (${s.relation})` : s.name)).join(" → ")}`
          : "лично не знаком, цепочки нет";
      }
      return `- ${p.name}${about ? `: ${about}` : ""} [${reach}]`;
    }),
  );
  return fence("people", lines.join("\n"));
}

const THOUGHTS_LIMIT = 6;
/** A page is cut here in the prompt; its start (intro and first sections) matters most. */
const TOPIC_CHARS = 5_000;

/** The topic pages closest to the question, as text for the model, with their letters. */
export async function describeTopics(
  db: Database,
  userId: string,
  vector: number[],
): Promise<{ text: string; topics: { letter: string; id: string; title: string }[] } | null> {
  const near = await findSimilarTopics(db, userId, vector, { limit: TOPICS_LIMIT, minScore: 0.35 });
  const pages = (await Promise.all(near.map((t) => getTopic(db, userId, t.id)))).filter(
    (t) => t?.body,
  );
  if (pages.length === 0) return null;
  const topics = pages.flatMap((t, i) =>
    t ? [{ letter: `T${i + 1}`, id: t.id, title: t.title }] : [],
  );
  const blocks = pages.flatMap((t, i) =>
    t
      ? [fence("topic", t.body.slice(0, TOPIC_CHARS), { letter: `T${i + 1}`, title: t.title })]
      : [],
  );
  return { text: `<topics>\n${blocks.join("\n\n")}\n</topics>`, topics };
}

/** The person's own thoughts closest to the question, as text for the model; null when none. */
export async function describeThoughts(
  deps: { db: Database; ai: AiProvider },
  userId: string,
  question: string,
): Promise<string | null> {
  const [vector] = await deps.ai.embed([question], { purpose: "embed_query", userId });
  if (!vector) return null;
  return thoughtsContext(deps.db, userId, vector);
}

async function thoughtsContext(
  db: Database,
  userId: string,
  vector: number[],
): Promise<string | null> {
  const thoughts = await findSimilarThoughts(db, userId, vector, {
    limit: THOUGHTS_LIMIT,
    minScore: 0.3,
  });
  if (thoughts.length === 0) return null;
  const lines = thoughts.map(
    (t) => `- ${t.title}: ${t.body}${t.userTake ? ` (мнение пользователя: ${t.userTake})` : ""}`,
  );
  return fence("thoughts", lines.join("\n"));
}

/**
 * The answer is shown as plain text in Telegram and on the site, so Markdown the model adds
 * anyway would show up as raw asterisks. Bold/italic markers and heading hashes go; list
 * bullets become dashes.
 */
export function stripMarkdown(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/(^|[\s(])\*(\S[^*\n]*?)\*(?=[\s).,!?:;]|$)/gm, "$1$2")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[*+-]\s+/gm, "— ")
    .replace(/`([^`\n]+)`/g, "$1");
}

/** RAG over the user's base: hybrid search for context, the smart tier for an answer with citations. */
export async function answerQuestion(
  deps: { db: Database; ai: AiProvider },
  userId: string,
  question: string,
): Promise<ChatAnswer> {
  const q = question.trim();
  if (!q) return { answer: NOTHING_FOUND, citations: [] };
  const [vector] = await deps.ai.embed([q], { purpose: "embed_query", userId });
  const [results, people, thoughts, topics, profile] = await Promise.all([
    searchItems(deps, userId, q, SOURCES_LIMIT).then((r) => r.slice(0, SOURCES_LIMIT)),
    describePeople(deps.db, userId),
    vector ? thoughtsContext(deps.db, userId, vector) : null,
    vector ? describeTopics(deps.db, userId, vector) : null,
    getProfile(deps.db, userId),
  ]);
  if (results.length === 0 && !people && !thoughts && !topics)
    return { answer: NOTHING_FOUND, citations: [] };

  const sources: Citation[] = results.map(({ item, snippet }, i) => ({
    n: i + 1,
    itemId: item.id,
    title: item.title ?? item.sourceUrl ?? "Без названия",
    url: item.sourceUrl,
    quote: quoteOf(snippet || item.summary || ""),
  }));
  const context = results
    .map(({ item, snippet }, i) =>
      fence(
        "source",
        [
          `Заголовок: ${sources[i]?.title}`,
          item.summary ? `Кратко: ${item.summary}` : null,
          `Фрагмент: ${snippet.slice(0, SNIPPET_CHARS)}`,
        ]
          .filter(Boolean)
          .join("\n"),
        { n: i + 1 },
      ),
    )
    .join("\n\n");

  const result = await deps.ai.generateObject({
    tier: "smart",
    purpose: "chat_answer",
    userId,
    system: SYSTEM,
    prompt: [profileBlock(profile), topics?.text, thoughts, people, context, `Вопрос: ${q}`]
      .filter(Boolean)
      .join("\n\n"),
    schema: answerSchema,
    maxTokens: 4_000,
  });
  // Keep only numbers that exist and that the text really cites, in order of first mention.
  const cited = [...result.answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  const used = new Set([...cited, ...result.used_sources]);
  return {
    answer: stripMarkdown(result.answer),
    citations: sources.filter((s) => used.has(s.n)),
    related: sources.filter((s) => !used.has(s.n)),
    topics: (topics?.topics ?? [])
      .filter((t) => result.used_topics.some((l) => l.trim().toUpperCase() === t.letter))
      .map(({ id, title }) => ({ id, title })),
  };
}
