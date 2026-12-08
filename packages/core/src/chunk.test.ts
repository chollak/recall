import { describe, expect, it } from "vitest";
import { CHUNK_MAX_CHARS, chunkText, embeddingInput } from "./chunk";

describe("chunkText", () => {
  it("keeps short text whole and drops empty text", () => {
    expect(chunkText("  одна мысль  ")).toEqual(["одна мысль"]);
    expect(chunkText("   ")).toEqual([]);
  });

  it("splits long text into bounded chunks that cover every paragraph", () => {
    const paragraphs = Array.from({ length: 30 }, (_, i) => `Абзац ${i}. ${"слово ".repeat(40)}`);
    const chunks = chunkText(paragraphs.join("\n\n"));
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(CHUNK_MAX_CHARS);
    for (let i = 0; i < 30; i++) expect(chunks.some((c) => c.includes(`Абзац ${i}.`))).toBe(true);
  });

  it("hard-splits a single giant word run", () => {
    const chunks = chunkText("а".repeat(5_000));
    expect(chunks.every((c) => c.length <= CHUNK_MAX_CHARS)).toBe(true);
    expect(chunks.join("").length).toBe(5_000);
  });

  it("prefixes the embedded text with title and summary", () => {
    expect(embeddingInput("кусок", { title: "T", summary: "S" })).toBe("T\nS\n\nкусок");
  });
});
