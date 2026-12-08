import { describe, expect, it } from "vitest";
import { displayTitle, domainOf, statusLabel } from "./item-view";

describe("item view helpers", () => {
  it("shows a bare domain for http(s) links only", () => {
    expect(domainOf("https://www.habr.com/ru/articles/1")).toBe("habr.com");
    expect(domainOf("javascript:alert(1)")).toBeNull();
    expect(domainOf("not a url")).toBeNull();
    expect(domainOf(null)).toBeNull();
  });

  it("speaks human about status", () => {
    expect(statusLabel({ status: "ready", type: "link" })).toBeNull();
    expect(statusLabel({ status: "new", type: "voice" })).toBe("ждёт расшифровки");
    expect(statusLabel({ status: "failed", type: "note" })).toBe("не удалось разобрать");
  });

  it("falls back from title to text to url", () => {
    expect(displayTitle({ title: null, rawText: "  мысль ", sourceUrl: null })).toBe("мысль");
    expect(displayTitle({ title: null, rawText: null, sourceUrl: "https://x.dev" })).toBe(
      "https://x.dev",
    );
  });
});
