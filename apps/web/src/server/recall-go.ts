import { createHmac, randomBytes } from "node:crypto";
import type { AiProvider } from "@recall/ai";
import type { ChatAnswer } from "@recall/core/chat";
import { z } from "zod";

/**
 * Client for the Go program's internal API (go/internal/api). The web app sends its AI work
 * there, so only the Go program holds the OpenAI key and the web «Спросить ИИ» gets the same
 * agent as the bot.
 */
export interface RecallGo {
  /** Internal API base, e.g. http://recall-go:8081. */
  url: string;
  /** CREDENTIALS_KEY, else TELEGRAM_WEBHOOK_SECRET: the token is derived from it. */
  key: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** The bearer token; go/internal/api.Token computes the same. */
export function internalToken(key: string): string {
  return createHmac("sha256", key).update("recall-internal-api").digest("hex");
}

async function post(
  go: RecallGo,
  path: string,
  body: unknown,
  requestId: string,
): Promise<Response> {
  return (go.fetch ?? fetch)(new URL(path, go.url), {
    method: "POST",
    headers: {
      authorization: `Bearer ${internalToken(go.key)}`,
      "content-type": "application/json",
      "x-request-id": requestId,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(go.timeoutMs ?? 90_000),
  });
}

export class RecallGoError extends Error {
  override name = "RecallGoError";
}

const citation = z.object({
  n: z.number().int(),
  itemId: z.string(),
  title: z.string(),
  url: z.string().optional(),
  quote: z.string().optional(),
});
const askReply = z.object({
  answer: z.string(),
  citations: z.array(citation),
  related: z.array(citation),
  topics: z.array(z.string()),
});
const limited = z.object({ retryAfterMinutes: z.number().int().positive() });
const embedReply = z.object({ embeddings: z.array(z.array(z.number())) });

export type AskResult =
  | { ok: true; answer: ChatAnswer; topicTitles: string[] }
  | { ok: false; retryAfterMinutes: number };

function newRequestId(): string {
  return randomBytes(8).toString("hex");
}

/** Answers a question from the person's base with the Go agent. */
export async function askRecall(
  go: RecallGo,
  userId: string,
  question: string,
  requestId = newRequestId(),
): Promise<AskResult> {
  const res = await post(go, "/internal/ask", { userId, question }, requestId);
  if (res.status === 429) {
    return { ok: false, retryAfterMinutes: limited.parse(await res.json()).retryAfterMinutes };
  }
  if (!res.ok) throw new RecallGoError(`ask failed: HTTP ${res.status}`);
  const r = askReply.parse(await res.json());
  const toCitation = (c: z.infer<typeof citation>) => ({
    n: c.n,
    itemId: c.itemId,
    title: c.title,
    url: c.url ?? null,
    quote: c.quote,
  });
  return {
    ok: true,
    answer: {
      answer: r.answer,
      citations: r.citations.map(toCitation),
      related: r.related.map(toCitation),
    },
    topicTitles: r.topics,
  };
}

/**
 * An AiProvider for code shared with the Go side (search) that only embeds, through the Go
 * program. Text generation and speech are not offered to the web app.
 */
export function recallGoAi(go: RecallGo): AiProvider {
  const unavailable = async (): Promise<never> => {
    throw new RecallGoError("only embeddings are available in the web app");
  };
  return {
    generateText: unavailable,
    generateObject: unavailable,
    transcribe: unavailable,
    async embed(texts, context) {
      const res = await post(
        go,
        "/internal/embed",
        { userId: context.userId, purpose: context.purpose, texts },
        newRequestId(),
      );
      if (!res.ok) throw new RecallGoError(`embed failed: HTTP ${res.status}`);
      return embedReply.parse(await res.json()).embeddings;
    },
  };
}

const undoReply = z.object({ summary: z.string() });
const undoRefused = z.object({ error: z.string() });

export type UndoResult = { ok: true; summary: string } | { ok: false; reason: string };

/** Undoes a change Recall made by itself (an ai_actions row), with the same code as the bot. */
export async function undoAction(
  go: RecallGo,
  userId: string,
  actionId: string,
  requestId = newRequestId(),
): Promise<UndoResult> {
  const res = await post(go, "/internal/undo", { userId, actionId }, requestId);
  if (res.status === 404) return { ok: false, reason: "Не нашёл это изменение." };
  if (res.status === 409) {
    const body = undoRefused.safeParse(await res.json().catch(() => null));
    return { ok: false, reason: body.success ? body.data.error : "Отменить уже нельзя." };
  }
  if (!res.ok) throw new RecallGoError(`undo failed: HTTP ${res.status}`);
  return { ok: true, summary: undoReply.parse(await res.json()).summary };
}
