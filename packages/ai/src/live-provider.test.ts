import type OpenAI from "openai";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AiOutputError, AiRefusalError } from "./errors";
import { LiveAiProvider } from "./live-provider";
import { costUsd } from "./pricing";
import type { AiCallRecord } from "./types";

const usage = { input_tokens: 1000, output_tokens: 200 };

function reply(fields: Record<string, unknown> = {}) {
  return {
    model: "gpt-6-luna-2026-10-01",
    status: "completed",
    output: [{ type: "message", content: [{ type: "output_text", text: "hello" }] }],
    output_text: "hello",
    usage,
    ...fields,
  };
}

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
  const openai = {
    responses: { create, parse },
    embeddings: { create: embeddings },
  } as unknown as OpenAI;
  const records: AiCallRecord[] = [];
  const ai = new LiveAiProvider({ openai, recorder: (r) => void records.push(r) });
  return { ai, create, parse, embeddings, records };
}

const base = { system: "sys", prompt: "hi", purpose: "test", userId: "u1" };
const schema = z.object({ title: z.string() });

describe("LiveAiProvider", () => {
  it("uses the small model at low effort for the fast tier, storing nothing", async () => {
    const { ai, create } = setup(reply());
    await expect(ai.generateText({ ...base, tier: "fast" })).resolves.toBe("hello");
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      model: "gpt-6-luna",
      instructions: "sys",
      input: "hi",
      reasoning: { effort: "low" },
      store: false,
    });
  });

  it("uses the larger model at medium effort for the smart tier", async () => {
    const { ai, create } = setup(reply({ model: "gpt-6.2-sol" }));
    await ai.generateText({ ...base, tier: "smart" });
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      model: "gpt-6.2-sol",
      reasoning: { effort: "medium" },
    });
  });

  it("records usage and cost of the snapshot that answered", async () => {
    const { ai, records } = setup(reply());
    await ai.generateText({ ...base, tier: "fast" });
    const cost = costUsd("gpt-6-luna-2026-10-01", 1000, 200);
    expect(cost).toBeCloseTo(costUsd("gpt-6-luna", 1000, 200));
    expect(cost).toBeGreaterThan(0);
    expect(records).toEqual([
      expect.objectContaining({
        userId: "u1",
        purpose: "test",
        model: "gpt-6-luna-2026-10-01",
        tokensIn: 1000,
        tokensOut: 200,
        costUsd: cost,
      }),
    ]);
  });

  it("returns parsed structured output with a JSON schema format", async () => {
    const { ai, parse } = setup(reply({ output_parsed: { title: "T" } }));
    await expect(ai.generateObject({ ...base, tier: "fast", schema })).resolves.toEqual({
      title: "T",
    });
    expect(parse.mock.calls[0]?.[0]).toMatchObject({
      text: { format: { type: "json_schema", name: "output" } },
    });
  });

  it("throws typed errors on refusal and on truncated output", async () => {
    const refused = setup(
      reply({
        output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }],
        output_text: "",
      }),
    );
    await expect(refused.ai.generateText({ ...base, tier: "smart" })).rejects.toBeInstanceOf(
      AiRefusalError,
    );
    const cut = setup(
      reply({
        status: "incomplete",
        incomplete_details: { reason: "max_output_tokens" },
        output_parsed: null,
      }),
    );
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
    const openai = {
      responses: { create: vi.fn().mockResolvedValue(reply({ output_text: "ok" })) },
    } as unknown as OpenAI;
    const ai = new LiveAiProvider({
      openai,
      recorder: () => {
        throw new Error("db down");
      },
      onRecordError,
    });
    await expect(ai.generateText({ ...base, tier: "fast" })).resolves.toBe("ok");
    expect(onRecordError).toHaveBeenCalledOnce();
  });

  it("prices speech-to-text by the minute", async () => {
    const records: AiCallRecord[] = [];
    const openai = {
      audio: { transcriptions: { create: vi.fn().mockResolvedValue({ text: "привет" }) } },
    } as unknown as OpenAI;
    const ai = new LiveAiProvider({ openai, recorder: (r) => void records.push(r) });
    const audio = {
      data: new Uint8Array([1]),
      filename: "v.ogg",
      mimeType: "audio/ogg",
      durationSec: 90,
    };
    await expect(ai.transcribe(audio, { purpose: "transcribe" })).resolves.toBe("привет");
    expect(records[0]?.costUsd).toBeCloseTo(0.0045);
  });
});
