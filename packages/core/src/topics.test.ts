import { FakeAiProvider } from "@recall/ai";
import { describe, expect, it } from "vitest";
import {
  citedRefs,
  cleanTitle,
  lostTooMuch,
  renumberCitations,
  rewriteTopic,
  routeThoughts,
  wikiLinks,
} from "./topics";

const thought = (title: string) => ({ title, body: `${title}.`, userTake: null });

describe("routeThoughts", () => {
  it("maps page numbers to ids, drops duplicates and caps the number of pages", async () => {
    const ai = new FakeAiProvider().respondWith("route_topics", {
      updates: [
        { page: 2, newTitle: null, newSummary: null, parent: null, thoughts: [1, 1, 9] },
        { page: 2, newTitle: null, newSummary: null, parent: null, thoughts: [2] },
        { page: null, newTitle: "  Скоринг [ИП] ", newSummary: "Как", parent: 1, thoughts: [2] },
        { page: null, newTitle: "", newSummary: null, parent: null, thoughts: [1] },
        { page: 7, newTitle: "Маркетинг", newSummary: null, parent: 9, thoughts: [1] },
        { page: null, newTitle: "Лишняя", newSummary: null, parent: null, thoughts: [1] },
      ],
    });
    const plans = await routeThoughts(ai, {
      userId: "u",
      thoughts: [thought("a"), thought("b")],
      candidates: [
        { id: "t1", title: "Service-credit", summary: "" },
        { id: "t2", title: "Глоссарий", summary: "Термины" },
      ],
    });
    expect(plans).toEqual([
      { kind: "existing", topicId: "t2", thoughts: [1] },
      { kind: "new", title: "Скоринг ИП", summary: "Как", parentId: "t1", thoughts: [2] },
      { kind: "new", title: "Маркетинг", summary: "", parentId: null, thoughts: [1] },
    ]);
    expect(String(ai.calls[0]?.input)).toContain("2. Глоссарий — Термины");
  });
});

describe("rewriteTopic", () => {
  it("strips a leading heading and cleans the split title", async () => {
    const ai = new FakeAiProvider().respondWith("write_topic", {
      summary: " О скоринге ",
      body: "# Скоринг\n\nТекст [1].",
      split: { title: "Лимиты/ИП", summary: "s", body: "# Лимиты\nЛимиты [1]." },
    });
    const out = await rewriteTopic(ai, {
      userId: "u",
      title: "Скоринг",
      summary: "",
      body: "",
      sources: [{ ref: 1, ...thought("a"), userTake: "Согласен" }],
      otherTitles: ["Глоссарий"],
    });
    expect(out).toEqual({
      summary: "О скоринге",
      body: "Текст [1].",
      split: { title: "Лимиты ИП", summary: "s", body: "Лимиты [1]." },
    });
    expect(String(ai.calls[0]?.input)).toContain("Мнение человека: Согласен");
  });
});

describe("helpers", () => {
  it("finds wiki links and citations without mixing them up", () => {
    const body = "См. [[Глоссарий]] и [[Скоринг|скоринг]]. Факт [2]. Ещё [1, 3]. [[Глоссарий]]";
    expect(wikiLinks(body)).toEqual(["Глоссарий", "Скоринг"]);
    expect(citedRefs(body)).toEqual([1, 2, 3]);
  });

  it("renumbers citations and drops unknown ones", () => {
    const map = new Map([
      [4, 1],
      [7, 2],
    ]);
    expect(renumberCitations("А [4]. Б [7, 9]. В [9]. [[Тема]]", map)).toBe(
      "А [1]. Б [2]. В . [[Тема]]",
    );
  });

  it("guards against a rewrite that lost most of the page", () => {
    const old = "x".repeat(1000);
    expect(lostTooMuch(old, { summary: "s", body: "x".repeat(500), split: null })).toBe(true);
    expect(lostTooMuch(old, { summary: "s", body: "x".repeat(900), split: null })).toBe(false);
    expect(
      lostTooMuch(old, { summary: "s", body: "x", split: { title: "t", summary: "s", body: "b" } }),
    ).toBe(false);
    expect(cleanTitle("a: b?")).toBe("a b");
  });
});
