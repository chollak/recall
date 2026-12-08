import { describe, expect, it } from "vitest";
import { parseBookmarksHtml, parseImportFile, parseTelegramExport } from "./import";

const now = new Date("2026-12-08T00:00:00Z");

const BOOKMARKS = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3>Dev</H3>
  <DL><p>
    <DT><A HREF="https://example.com/rag" ADD_DATE="1700000000">RAG guide</A>
    <DT><A HREF="https://example.com/rag" ADD_DATE="1700000001">RAG again</A>
    <DT><A HREF="javascript:alert(1)">bookmarklet</A>
    <DT><A HREF="https://example.org/">  </A>
    <DT><A HREF="https://example.net/?a=1&amp;b=2" ICON="data:x">Q &amp; A &#8212; <b>ok</b></A>
  </DL><p>
</DL>`;

describe("parseBookmarksHtml", () => {
  it("keeps unique web links with their titles and dates", () => {
    expect(parseBookmarksHtml(BOOKMARKS, now)).toEqual([
      {
        type: "link",
        sourceUrl: "https://example.com/rag",
        rawText: null,
        title: "RAG guide",
        createdAt: new Date(1_700_000_000_000),
      },
      {
        type: "link",
        sourceUrl: "https://example.org/",
        rawText: null,
        title: null,
        createdAt: now,
      },
      {
        type: "link",
        sourceUrl: "https://example.net/?a=1&b=2",
        rawText: null,
        title: "Q & A — ok",
        createdAt: now,
      },
    ]);
  });
});

describe("parseTelegramExport", () => {
  const exported = {
    name: "Saved Messages",
    messages: [
      { type: "service", text: "" },
      {
        type: "message",
        date_unixtime: "1765000000",
        text: [{ type: "link", text: "https://example.com/post" }],
      },
      {
        type: "message",
        date_unixtime: "1765000100",
        forwarded_from: "Канал",
        text: ["Пост про ", { type: "bold", text: "сон" }],
      },
      {
        type: "message",
        text: [
          "Идея: ",
          { type: "text_link", text: "статья", href: "https://example.com/a" },
          " про найм",
        ],
      },
      { type: "message", text: "" },
    ],
  };

  it("turns links, forwards and notes into items", () => {
    expect(parseTelegramExport(exported, now)).toEqual([
      {
        type: "link",
        sourceUrl: "https://example.com/post",
        rawText: null,
        title: null,
        createdAt: new Date(1_765_000_000_000),
      },
      {
        type: "telegram_post",
        sourceUrl: null,
        rawText: "Пост про сон",
        title: null,
        createdAt: new Date(1_765_000_100_000),
      },
      {
        type: "note",
        sourceUrl: "https://example.com/a",
        rawText: "Идея: статья про найм",
        title: null,
        createdAt: now,
      },
    ]);
  });

  it("is picked by content and rejects other JSON", () => {
    expect(parseImportFile(JSON.stringify(exported), now)).toHaveLength(3);
    expect(parseImportFile(BOOKMARKS, now)).toHaveLength(3);
    expect(() => parseImportFile('{"foo": 1}', now)).toThrow();
  });
});
