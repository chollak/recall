import { FakeAiProvider } from "@recall/ai";
import { describe, expect, it } from "vitest";
import { extractThoughts, thoughtEmbeddingInput } from "./thoughts";

const known = [
  { id: "k1", title: "Сжатие важнее хранения", body: "..." },
  { id: "k2", title: "Заметки для будущего себя", body: "..." },
];

const t = (title: string, links: { ref: number; relation: string }[] = []) => ({
  title: ` ${title} `,
  body: "Тело ",
  quote: "  ",
  links,
});

describe("extractThoughts", () => {
  it("maps links to known thoughts and drops duplicates", async () => {
    const ai = new FakeAiProvider().respondWith("extract_thoughts", {
      thoughts: [
        t("Новая мысль", [
          { ref: 1, relation: "develops" },
          { ref: 9, relation: "similar" },
        ]),
        t("Повтор", [{ ref: 2, relation: "duplicate" }]),
        t("Ещё одна"),
        t("Третья"),
        t("Лишняя"),
      ],
    });
    const out = await extractThoughts(ai, {
      userId: "u",
      title: "Статья",
      text: "текст",
      own: false,
      known,
    });
    expect(out.map((o) => o.title)).toEqual(["Новая мысль", "Ещё одна", "Третья"]);
    expect(out[0]).toMatchObject({ body: "Тело", quote: null });
    expect(out[0]?.links).toEqual([{ thoughtId: "k1", relation: "develops" }]);
    const prompt = String(ai.calls[0]?.input);
    expect(prompt).toContain("1. Сжатие важнее хранения");
    expect(prompt).toContain("<record>\nтекст\n</record>");
  });

  it("keeps one thought for the person's own note", async () => {
    const ai = new FakeAiProvider().respondWith("extract_thoughts", {
      thoughts: [t("Моя"), t("Вторая")],
    });
    const out = await extractThoughts(ai, {
      userId: "u",
      title: null,
      text: "x",
      own: true,
      known: [],
    });
    expect(out.map((o) => o.title)).toEqual(["Моя"]);
  });

  it("builds the embedding text from title and body", () => {
    expect(thoughtEmbeddingInput({ title: "A", body: "B" })).toBe("A\nB");
  });
});
