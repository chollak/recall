import { describe, expect, it } from "vitest";
import { extractArticle, extractPage, MAX_ARTICLE_CHARS, readableUrl } from "./extract";

const paragraph = "Это содержательный абзац статьи о том, как устроен поиск по смыслу. ".repeat(8);

describe("extractArticle", () => {
  it("keeps the article and drops navigation and footer", () => {
    const html = `<html><head><title>Сайт | Поиск по смыслу</title></head><body>
      <nav>Главная Блог Контакты</nav>
      <article><h1>Поиск по смыслу</h1><p>${paragraph}</p><p>${paragraph}</p></article>
      <footer>© 2026 Все права защищены</footer></body></html>`;
    const article = extractArticle(html);
    expect(article.text).toContain("содержательный абзац");
    expect(article.text).not.toContain("Все права защищены");
    expect(article.title).toMatch(/Поиск по смыслу/);
  });

  it("falls back to body text and og:title on short pages", () => {
    const html = `<html><head><meta property="og:title" content="Короткая заметка"></head>
      <body><p>Всего одна строка.</p></body></html>`;
    expect(extractArticle(html)).toEqual({ title: "Короткая заметка", text: "Всего одна строка." });
  });

  it("caps very long pages", () => {
    const html = `<html><body><article><p>${"слово ".repeat(20_000)}</p></article></body></html>`;
    expect(extractArticle(html).text.length).toBeLessThanOrEqual(MAX_ARTICLE_CHARS);
  });

  it("keeps line breaks between blocks on landing pages", () => {
    const html = `<html><body><nav><a>Docs</a><a>FAQ</a></nav>
      <div><div>create</div><div>evaluate</div><div>refine</div></div>
      <div><span>Detects slop.</span><div>62 checks</div></div>
      <ul><li>one</li><li>two</li></ul>
      <footer><a>Changelog</a><a>FAQ</a></footer></body></html>`;
    const { text } = extractArticle(html);
    expect(text).not.toMatch(/createevaluate/);
    expect(text).toMatch(/create\n+evaluate\n+refine/);
    expect(text).toMatch(/- one\n+- two/);
    expect(text).not.toContain("Changelog");
    expect(text).not.toContain("Docs");
  });

  it("keeps paragraph breaks in articles", () => {
    const html = `<html><body><article><h1>Заголовок</h1><p>${paragraph}</p><p>Второй. ${paragraph}</p></article></body></html>`;
    expect(extractArticle(html).text).toMatch(/\n\nВторой\./);
  });
});

describe("extractPage", () => {
  it("passes Markdown through and takes the title from front matter", () => {
    const md =
      "---\nname: better-ui\ndescription: Make UI better\n---\n\n# Better UI\n\nUse spacing.";
    const page = extractPage(md, "https://raw.githubusercontent.com/a/b/main/SKILL.md");
    expect(page.title).toBe("better-ui");
    expect(page.text).toContain("# Better UI\n\nUse spacing.");
  });

  it("uses the first heading when there is no front matter", () => {
    expect(extractPage("# Заметка\nтекст", "https://x.dev/notes").title).toBe("Заметка");
  });

  it("treats HTML as a page", () => {
    expect(extractPage("<html><body><p>Привет</p></body></html>", "https://x.dev/").text).toBe(
      "Привет",
    );
  });
});

describe("readableUrl", () => {
  it("reads GitHub file pages from their raw copy", () => {
    expect(
      readableUrl(
        "https://github.com/vercel-labs/agent-skills/blob/main/skills/web-design-guidelines/SKILL.md",
      ),
    ).toBe(
      "https://raw.githubusercontent.com/vercel-labs/agent-skills/main/skills/web-design-guidelines/SKILL.md",
    );
  });

  it("leaves other links alone", () => {
    expect(readableUrl("https://github.com/vercel-labs/agent-skills")).toBe(
      "https://github.com/vercel-labs/agent-skills",
    );
    expect(readableUrl("https://impeccable.style/")).toBe("https://impeccable.style/");
  });
});
