import type { AiProvider } from "@recall/ai";
import { extractThoughts, type Relation, thoughtEmbeddingInput } from "@recall/core/thoughts";
import {
  type Database,
  findSimilarThoughts,
  findThoughtByTakeItem,
  getItem,
  getUserById,
  saveItemThoughts,
  saveThoughtLinks,
  setThoughtMessageId,
  setThoughtTake,
  type Thought,
} from "@recall/db";
import { type Logger, withContextFields } from "@recall/observability";
import type { InlineButtons, SendMessage } from "./telegram-send";

export interface ExtractDeps {
  db: Database;
  ai: AiProvider;
  logger: Logger;
  sendMessage?: SendMessage | undefined;
  now?: () => Date;
}

/** Records saved longer ago than this get their thoughts quietly (backfill), without Telegram. */
export const FRESH_MS = 60 * 60_000;
/** Below this similarity an older thought is not worth showing to the model as a neighbour. */
const NEIGHBOUR_MIN_SCORE = 0.35;

export const RELATION_LABEL: Record<Relation, string> = {
  develops: "развивает",
  contradicts: "спорит с",
  example: "пример к",
  similar: "перекликается с",
};

/** Keep / skip / my take; the bot handles `th:<action>:<thought id>`. */
export function thoughtButtons(thoughtId: string): InlineButtons {
  return [
    [
      { text: "✓ Беру", data: `th:keep:${thoughtId}` },
      { text: "✕ Мимо", data: `th:skip:${thoughtId}` },
      { text: "💬 Моё мнение", data: `th:take:${thoughtId}` },
    ],
  ];
}

export function thoughtMessage(
  t: { title: string; body: string },
  links: { relation: Relation; title: string }[],
): string {
  const lines = [`💡 ${t.title}`, "", t.body];
  for (const l of links.slice(0, 2))
    lines.push("", `↔ ${RELATION_LABEL[l.relation]} вашей мыслью «${l.title}»`);
  return lines.join("\n");
}

const SKIP_KINDS = new Set(["task", "reminder", "contact"]);

/**
 * Pulls 1–3 thoughts out of a ready record, links them to the person's older thoughts and,
 * for a fresh record, offers them in Telegram with keep / skip / take buttons.
 * A voice record that answers a thought becomes that thought's take instead.
 * Returns how many thoughts were saved.
 */
export function extractItemThoughts(
  deps: ExtractDeps,
  job: { itemId: string; userId: string },
): Promise<number> {
  return withContextFields({ itemId: job.itemId, userId: job.userId }, async () => {
    const item = await getItem(deps.db, job.userId, job.itemId);
    if (item?.status !== "ready" || item.thoughtsAt) return 0;
    const owner = await getUserById(deps.db, item.userId);
    const text = item.cleanText ?? item.rawText ?? item.summary ?? "";

    const answered = await findThoughtByTakeItem(deps.db, item.userId, item.id);
    if (answered) {
      await setThoughtTake(deps.db, item.userId, answered.id, text);
      await saveItemThoughts(deps.db, item.userId, item.id, []);
      if (owner?.telegramId && deps.sendMessage)
        await deps
          .sendMessage(owner.telegramId, `💬 Записал ваше мнение к мысли «${answered.title}».`)
          .catch((err: unknown) => deps.logger.warn({ err }, "take confirmation not sent"));
      deps.logger.info({ thoughtId: answered.id }, "voice take saved");
      return 0;
    }
    if ((item.kind && SKIP_KINDS.has(item.kind)) || !text.trim()) {
      await saveItemThoughts(deps.db, item.userId, item.id, []);
      return 0;
    }

    const own = item.type === "note" || item.type === "voice";
    const [itemVector] = await deps.ai.embed(
      [[item.title, item.summary].filter(Boolean).join("\n") || text.slice(0, 2000)],
      { purpose: "embed_thought", userId: item.userId },
    );
    const neighbours = itemVector
      ? await findSimilarThoughts(deps.db, item.userId, itemVector, {
          limit: 8,
          minScore: NEIGHBOUR_MIN_SCORE,
          excludeItemId: item.id,
        })
      : [];
    const extracted = await extractThoughts(deps.ai, {
      userId: item.userId,
      title: item.title,
      text,
      own,
      known: neighbours,
      profile: owner?.profile,
    });
    const vectors = extracted.length
      ? await deps.ai.embed(extracted.map(thoughtEmbeddingInput), {
          purpose: "embed_thought",
          userId: item.userId,
        })
      : [];
    const saved = await saveItemThoughts(
      deps.db,
      item.userId,
      item.id,
      extracted.map((t, i) => ({
        title: t.title,
        body: t.body,
        quote: t.quote,
        status: own ? "kept" : "proposed",
        embedding: vectors[i] ?? [],
      })),
    );
    const scoreOf = new Map(neighbours.map((n) => [n.id, n.score]));
    const titleOf = new Map(neighbours.map((n) => [n.id, n.title]));
    await saveThoughtLinks(
      deps.db,
      saved.flatMap((s, i) =>
        (extracted[i]?.links ?? []).map((l) => ({
          fromId: s.id,
          toId: l.thoughtId,
          relation: l.relation,
          score: scoreOf.get(l.thoughtId) ?? 0.5,
        })),
      ),
    );

    const now = deps.now?.() ?? new Date();
    const fresh = now.getTime() - item.createdAt.getTime() < FRESH_MS;
    if (fresh && owner?.telegramId && deps.sendMessage) {
      await offerInTelegram(deps, owner.telegramId, saved, (i) =>
        (extracted[i]?.links ?? []).flatMap((l) => {
          const title = titleOf.get(l.thoughtId);
          return title ? [{ relation: l.relation, title }] : [];
        }),
      );
    }
    deps.logger.info(
      { thoughts: saved.length, own, neighbours: neighbours.length, notified: fresh },
      "thoughts extracted",
    );
    return saved.length;
  });
}

async function offerInTelegram(
  deps: ExtractDeps,
  chatId: number,
  saved: Thought[],
  linksOf: (i: number) => { relation: Relation; title: string }[],
): Promise<void> {
  const send = deps.sendMessage;
  if (!send) return;
  for (const [i, t] of saved.entries()) {
    const links = linksOf(i);
    // The person's own note is kept as is; only a link to older thoughts is worth a message.
    if (t.status === "kept") {
      if (links.length === 0) continue;
      await send(chatId, thoughtMessage(t, links)).catch((err: unknown) =>
        deps.logger.warn({ err }, "thought link not sent"),
      );
      continue;
    }
    try {
      const messageId = await send(chatId, thoughtMessage(t, links), thoughtButtons(t.id));
      if (typeof messageId === "number")
        await setThoughtMessageId(deps.db, t.userId, t.id, messageId);
    } catch (err) {
      // The thought is saved and waits on the web page; a lost message is not worth a retry.
      deps.logger.warn({ err, thoughtId: t.id }, "thought offer not sent");
    }
  }
}
