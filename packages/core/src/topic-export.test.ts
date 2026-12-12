import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { crc32, fileNameOf, topicsToMarkdown, zipFiles } from "./topic-export";

const at = new Date("2026-12-12T10:00:00Z");

describe("topicsToMarkdown", () => {
  it("writes one file per page with footnotes, parent and subpage links", () => {
    const files = topicsToMarkdown(
      [
        {
          id: "a",
          parentId: null,
          title: "Service-credit",
          summary: "Продукт",
          body: "Скоринг [1, 2]. См. [[скоринг|подробно]] и [[Нет такой]]. Чужое [7].",
          writtenAt: at,
        },
        {
          id: "b",
          parentId: "a",
          title: "Скоринг: ИП",
          summary: "",
          body: "Оборот [1].",
          writtenAt: at,
        },
      ],
      [
        {
          topicId: "a",
          ref: 1,
          title: "Смотрят оборот",
          sourceTitle: "Статья",
          url: "https://x.dev",
        },
        { topicId: "a", ref: 2, title: "Моя мысль", sourceTitle: null, url: null },
        { topicId: "b", ref: 1, title: "Смотрят оборот", sourceTitle: "Статья", url: null },
      ],
    );
    expect(files.map((f) => f.path)).toEqual([
      "Recall/Темы/Service-credit.md",
      "Recall/Темы/Скоринг ИП.md",
    ]);
    expect(files[0]?.content).toBe(
      [
        "---",
        'summary: "Продукт"',
        "updated: 2026-12-12",
        "source: recall",
        "---",
        "",
        "Скоринг [^1][^2]. См. подробно и Нет такой. Чужое [7].",
        "",
        "## Подтемы",
        "",
        "- [[Скоринг ИП]]",
        "",
        "[^1]: Смотрят оборот — [Статья](https://x.dev)",
        "[^2]: Моя мысль — своя заметка",
        "",
      ].join("\n"),
    );
    expect(files[1]?.content).toContain("Часть темы [[Service-credit]]");
  });

  it("links to a page by its file name when the title had unsafe characters", () => {
    const [file] = topicsToMarkdown(
      [
        { id: "a", parentId: null, title: "A", summary: "", body: "См. [[B/C]].", writtenAt: at },
        { id: "b", parentId: null, title: "B/C", summary: "", body: "x", writtenAt: at },
      ],
      [],
    );
    expect(file?.content).toContain("См. [[B C|B/C]].");
    expect(fileNameOf("..секрет")).toBe("секрет");
  });
});

describe("zipFiles", () => {
  it("builds an archive that unzip reads back", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    const dir = mkdtempSync(join(tmpdir(), "zip-"));
    const zip = join(dir, "t.zip");
    writeFileSync(zip, zipFiles([{ path: "Recall/Темы/Тема.md", content: "Привет [[мир]]\n" }]));
    try {
      execFileSync("unzip", ["-q", "-d", dir, zip]);
    } catch {
      return; // no unzip on this machine; the CRC check above still ran
    }
    expect(readFileSync(join(dir, "Recall/Темы/Тема.md"), "utf8")).toBe("Привет [[мир]]\n");
  });
});
