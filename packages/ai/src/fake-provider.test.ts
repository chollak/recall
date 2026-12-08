import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AiOutputError } from "./errors";
import { FakeAiProvider, fakeEmbedding } from "./fake-provider";
import { EMBEDDING_DIMENSIONS } from "./types";

const tags = z.object({ tags: z.array(z.string()) });
const req = { tier: "fast" as const, system: "s", prompt: "p", schema: tags };

describe("FakeAiProvider", () => {
  it("returns canned structured answers validated by the caller's schema", async () => {
    const ai = new FakeAiProvider().respondWith("tag", { tags: ["ai", "notes"] });
    await expect(ai.generateObject({ ...req, purpose: "tag" })).resolves.toEqual({
      tags: ["ai", "notes"],
    });
    expect(ai.calls).toEqual([{ method: "generateObject", purpose: "tag", input: "p" }]);
  });

  it("fails loudly on a missing or invalid canned answer", async () => {
    const ai = new FakeAiProvider().respondWith("bad", { tags: "not-an-array" });
    await expect(ai.generateObject({ ...req, purpose: "missing" })).rejects.toThrow(AiOutputError);
    await expect(ai.generateObject({ ...req, purpose: "bad" })).rejects.toThrow(AiOutputError);
  });

  it("embeds deterministically into unit vectors of the right size", async () => {
    const ai = new FakeAiProvider();
    const [a, b, c] = await ai.embed(["hello", "hello", "world"], { purpose: "embed" });
    expect(a).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(Math.hypot(...fakeEmbedding("x"))).toBeCloseTo(1, 6);
  });
});
