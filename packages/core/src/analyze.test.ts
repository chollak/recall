import { FakeAiProvider } from "@recall/ai";
import { describe, expect, it } from "vitest";
import { analyzeItem, normalizeTags } from "./analyze";

describe("analyzeItem", () => {
  it("asks the fast tier with existing tags and normalises the answer", async () => {
    const ai = new FakeAiProvider().respondWith("analyze_item", {
      title: "Поиск по смыслу",
      summary: "Как работают эмбеддинги.",
      tags: ["#Поиск", "эмбеддинги ", "поиск"],
    });
    const result = await analyzeItem(ai, {
      userId: "u1",
      text: "текст статьи",
      sourceUrl: "https://x.dev",
      existingTags: ["ии"],
    });
    expect(result.tags).toEqual(["поиск", "эмбеддинги"]);
    const [call] = ai.calls;
    expect(call?.purpose).toBe("analyze_item");
    expect(call?.input).toContain("Теги пользователя: ии");
    expect(call?.input).toContain("<record>\nтекст статьи\n</record>");
  });
});

describe("normalizeTags", () => {
  it("dedupes, lowercases and keeps at most five", () => {
    expect(normalizeTags(["A", "a", " b  c ", "#d", "", "e", "f", "g"])).toEqual([
      "a",
      "b c",
      "d",
      "e",
      "f",
    ]);
  });
});
