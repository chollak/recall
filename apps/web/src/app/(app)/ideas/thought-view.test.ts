import { describe, expect, it } from "vitest";
import { hostOf, shortDate } from "./thought-view";

describe("thought view helpers", () => {
  it("shows the year only for other years", () => {
    const now = new Date("2026-12-09T10:00:00Z");
    expect(shortDate(new Date("2026-11-12T10:00:00Z"), "Asia/Tashkent", now)).toBe("12 нояб.");
    expect(shortDate(new Date("2025-11-12T10:00:00Z"), "Asia/Tashkent", now)).toBe(
      "12 нояб. 2025 г.",
    );
  });

  it("reads a host from a URL", () => {
    expect(hostOf("https://www.habr.com/ru/articles/1")).toBe("habr.com");
    expect(hostOf("not a url")).toBeNull();
    expect(hostOf(null)).toBeNull();
  });
});
