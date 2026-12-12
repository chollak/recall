import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown } from "./markdown";

describe("parseMarkdown", () => {
  it("reads headings, paragraphs, lists and quotes", () => {
    const blocks = parseMarkdown(
      "Введение\nв две строки.\n\n## Скоринг\n- Оборот [1]\n  продолжение\n- Лимит\n1. Первый\n> Моё мнение: да\n### Мелкое",
    );
    expect(blocks.map((b) => b.kind)).toEqual([
      "paragraph",
      "heading",
      "list",
      "list",
      "quote",
      "heading",
    ]);
    expect(blocks[0]).toEqual({
      kind: "paragraph",
      text: [{ kind: "text", text: "Введение в две строки." }],
    });
    const list = blocks[2];
    expect(list?.kind === "list" && list.items[0]).toEqual([
      { kind: "text", text: "Оборот " },
      { kind: "cite", refs: [1] },
      { kind: "text", text: " продолжение" },
    ]);
    expect(blocks[3]).toMatchObject({ kind: "list", ordered: true });
    expect(blocks[5]).toMatchObject({ kind: "heading", level: 3 });
  });
});

describe("parseInline", () => {
  it("tells page links, citations, links and bold apart", () => {
    expect(
      parseInline("**Важно**: см. [[Глоссарий|термины]], [2, 3] и [сайт](https://x.dev/a)."),
    ).toEqual([
      { kind: "bold", children: [{ kind: "text", text: "Важно" }] },
      { kind: "text", text: ": см. " },
      { kind: "page", title: "Глоссарий", label: "термины" },
      { kind: "text", text: ", " },
      { kind: "cite", refs: [2, 3] },
      { kind: "text", text: " и " },
      { kind: "link", href: "https://x.dev/a", label: "сайт" },
      { kind: "text", text: "." },
    ]);
  });

  it("keeps a javascript: link as text", () => {
    expect(parseInline("[x](javascript:alert(1))")).toEqual([
      { kind: "text", text: "[x](javascript:alert(1))" },
    ]);
  });
});
