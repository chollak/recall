import type Anthropic from "@anthropic-ai/sdk";
import type OpenAI from "openai";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AiOutputError, AiRefusalError } from "./errors";
import { LiveAiProvider } from "./live-provider";
import { costUsd } from "./pricing";
import type { AiCallRecord } from "./types";

const usage = { input_tokens: 1000, output_tokens: 200 };

function setup(response: Record<string, unknown>) {
  const create = vi.fn().mockResolvedValue(response);
  const parse = vi.fn().mockResolvedValue(response);
  const embeddings = vi.fn().mockResolvedValue({
    data: [
      { index: 1, embedding: [0, 1] },
      { index: 0, embedding: [1, 0] },
    ],
    usage: { prompt_tokens: 7 },
  });
  const anthropic = { beta: { messages: { create, parse } } } as unknown as Anthropic;
  const openai = { embeddings: { create: embeddings } } as unknown as OpenAI;
  const records: AiCallRecord[] = [];
  const ai = new LiveAiProvider({ anthropic, openai, recorder: (r) => void records.push(r) });
  return { ai, create, parse, embeddings, records };
}

const base = { system: "sys", prompt: "hi", purpose: "test", userId: "u1" };

describe("LiveAiProvider", () => {
  it("uses Haiku at low effort without fallbacks for the fast tier", async () => {
    const { ai, create } = setup({
      model: "claude-haiku-5-5",
      stop_reason: "end_turn",
      usage,
      content: [{ type: "text", text: "hello" }],
    });
    await expect(ai.generateText({ ...base, tier: "fast" })).resolves.toBe("hello");
    const params = create.mock.calls[0]?.[0];
    expect(params).toMatchObject({ model: "claude-haiku-5-5", output_config: { effort: "low" } });
    expect(params).not.toHaveProperty("fallbacks");
  });

  it("uses Sonnet with server-side fallbacks for the smart tier", async () => {
    const { ai, create } = setup({
      model: "claude-sonnet-5-5",
      stop_reason: "end_turn",
      usage,
      content: [{ type: "text", text: "a" }],
    });
    await ai.generateText({ ...base, tier: "smart" });
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      model: "claude-sonnet-5-5",
      fallbacks: "default",
      betas: ["server-side-fallback-2026-07-01"],
    });
  });

  it("records usage and cost of the model that actually answered", async () => {
    const { ai, records } = setup({
      model: "claude-haiku-5-5",
      stop_reason: "end_turn",
      usage,
      content: [],
    });
    await ai.generateText({ ...base, tier: "fast" });
    expect(records).toEqual([
      expect.objectContaining({
        userId: "u1",
        purpose: "test",
        model: "claude-haiku-5-5",
        tokensIn: 1000,
        tokensOut: 200,
        costUsd: costUsd("claude-haiku-5-5", 1000, 200),
      }),
    ]);
  });

  it("returns parsed structured output", async () => {
    const { ai } = setup({
      model: "claude-haiku-5-5",
      stop_reason: "end_turn",
      usage,
      parsed_output: { title: "T" },
    });
    const schema = z.object({ title: z.string() });
    await expect(ai.generateObject({ ...base, tier: "fast", schema })).resolves.toEqual({
      title: "T",
    });
  });

  it("throws typed errors on refusal and on truncated output", async () => {
    const schema = z.object({ title: z.string() });
    const refused = setup({
      model: "claude-sonnet-5-5",
      stop_reason: "refusal",
      stop_details: { category: "cyber" },
      usage,
      content: [],
    });
    await expect(refused.ai.generateText({ ...base, tier: "smart" })).rejects.toBeInstanceOf(
      AiRefusalError,
    );
    const cut = setup({
      model: "claude-haiku-5-5",
      stop_reason: "max_tokens",
      usage,
      parsed_output: null,
    });
    await expect(cut.ai.generateObject({ ...base, tier: "fast", schema })).rejects.toBeInstanceOf(
      AiOutputError,
    );
  });

  it("keeps embedding order by index and skips the call for no input", async () => {
    const { ai, embeddings } = setup({});
    await expect(ai.embed(["a", "b"], { purpose: "embed" })).resolves.toEqual([
      [1, 0],
      [0, 1],
    ]);
    await expect(ai.embed([], { purpose: "embed" })).resolves.toEqual([]);
    expect(embeddings).toHaveBeenCalledTimes(1);
  });

  it("never fails the call when the recorder throws", async () => {
    const onRecordError = vi.fn();
    const anthropic = {
      beta: {
        messages: {
          create: vi.fn().mockResolvedValue({
            model: "claude-haiku-5-5",
            stop_reason: "end_turn",
            usage,
            content: [{ type: "text", text: "ok" }],
          }),
        },
      },
    } as unknown as Anthropic;
    const ai = new LiveAiProvider({
      anthropic,
      openai: {} as OpenAI,
      recorder: () => {
        throw new Error("db down");
      },
      onRecordError,
    });
    await expect(ai.generateText({ ...base, tier: "fast" })).resolves.toBe("ok");
    expect(onRecordError).toHaveBeenCalledOnce();
  });
});
