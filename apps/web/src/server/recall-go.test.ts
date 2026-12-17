import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { askRecall, internalToken, RecallGoError, recallGoAi, undoAction } from "./recall-go";

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = (async (url: URL, init: RequestInit) => {
    calls.push({ url: url.toString(), init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}

const user = "00000000-0000-4000-8000-000000000001";

describe("recall-go client", () => {
  it("derives the same token as the Go side", () => {
    expect(internalToken("key")).toBe(
      createHmac("sha256", "key").update("recall-internal-api").digest("hex"),
    );
    expect(internalToken("key")).toHaveLength(64);
  });

  it("asks and maps the answer", async () => {
    const f = fakeFetch(200, {
      answer: "Онбординг важнее [1].",
      citations: [{ n: 1, itemId: "i1", title: "Статья", url: "https://x.dev" }],
      related: [{ n: 2, itemId: "i2", title: "Заметка" }],
      topics: ["Онбординг"],
    });
    const res = await askRecall(
      { url: "http://go:8081", key: "key", fetch: f.fetch },
      user,
      "что?",
      "req-12345",
    );
    expect(res).toEqual({
      ok: true,
      answer: {
        answer: "Онбординг важнее [1].",
        citations: [
          { n: 1, itemId: "i1", title: "Статья", url: "https://x.dev", quote: undefined },
        ],
        related: [{ n: 2, itemId: "i2", title: "Заметка", url: null, quote: undefined }],
      },
      topicTitles: ["Онбординг"],
    });
    const call = f.calls[0];
    expect(call?.url).toBe("http://go:8081/internal/ask");
    const headers = call?.init.headers as Record<string, string>;
    expect(headers.authorization).toBe(`Bearer ${internalToken("key")}`);
    expect(headers["x-request-id"]).toBe("req-12345");
    expect(JSON.parse(String(call?.init.body))).toEqual({ userId: user, question: "что?" });
  });

  it("reports the wait past the hourly cap", async () => {
    const f = fakeFetch(429, { retryAfterMinutes: 12 });
    await expect(
      askRecall({ url: "http://go:8081", key: "k", fetch: f.fetch }, user, "q"),
    ).resolves.toEqual({
      ok: false,
      retryAfterMinutes: 12,
    });
  });

  it("fails on errors and malformed replies", async () => {
    const down = fakeFetch(502, {});
    await expect(
      askRecall({ url: "http://go:8081", key: "k", fetch: down.fetch }, user, "q"),
    ).rejects.toThrow(RecallGoError);
    const bad = fakeFetch(200, { answer: 1 });
    await expect(
      askRecall({ url: "http://go:8081", key: "k", fetch: bad.fetch }, user, "q"),
    ).rejects.toThrow();
  });

  it("embeds through Go and offers nothing else", async () => {
    const f = fakeFetch(200, { embeddings: [[0.1, 0.2]] });
    const ai = recallGoAi({ url: "http://go:8081", key: "k", fetch: f.fetch });
    await expect(ai.embed(["запрос"], { purpose: "search_query", userId: user })).resolves.toEqual([
      [0.1, 0.2],
    ]);
    expect(JSON.parse(String(f.calls[0]?.init.body))).toEqual({
      userId: user,
      purpose: "search_query",
      texts: ["запрос"],
    });
    await expect(ai.generateText({} as never)).rejects.toThrow(RecallGoError);
  });
});

describe("undoAction", () => {
  const go = (status: number, body: unknown) => {
    const f = fakeFetch(status, body);
    return { f, go: { url: "http://go:8081", key: "k", fetch: f.fetch } };
  };

  it("undoes and returns the summary", async () => {
    const { f, go: g } = go(200, { summary: "Переписал «Кофе»" });
    await expect(undoAction(g, user, "a1")).resolves.toEqual({
      ok: true,
      summary: "Переписал «Кофе»",
    });
    expect(f.calls[0]?.url).toBe("http://go:8081/internal/undo");
    expect(JSON.parse(String(f.calls[0]?.init.body))).toEqual({ userId: user, actionId: "a1" });
  });

  it("explains a refusal", async () => {
    await expect(
      undoAction(go(409, { error: "Страницу уже поменяли." }).go, user, "a1"),
    ).resolves.toEqual({ ok: false, reason: "Страницу уже поменяли." });
    await expect(undoAction(go(404, {}).go, user, "a1")).resolves.toEqual({
      ok: false,
      reason: "Не нашёл это изменение.",
    });
  });

  it("throws on a server error", async () => {
    await expect(undoAction(go(500, {}).go, user, "a1")).rejects.toBeInstanceOf(RecallGoError);
  });
});
