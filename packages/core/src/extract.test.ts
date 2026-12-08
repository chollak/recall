import { describe, expect, it } from "vitest";
import { extractArticle, MAX_ARTICLE_CHARS } from "./extract";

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
});
