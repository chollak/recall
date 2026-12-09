import { describe, expect, it } from "vitest";
import { hasFilter, parseSearchParams, searchHref, toItemFilter } from "./search-filter";

describe("search filters", () => {
  it("parses known values and drops bad ones", () => {
    const p = parseSearchParams({
      q: "  вектор ",
      type: "link",
      kind: "nope",
      tag: ["ИИ", "x"],
      period: "week",
    });
    expect(p).toEqual({ q: "вектор", type: "link", kind: undefined, tag: "ии", period: "week" });
    expect(hasFilter(p)).toBe(true);
    expect(hasFilter(parseSearchParams({ q: "x", tag: " " }))).toBe(false);
  });

  it("turns the period into a since date", () => {
    const now = new Date("2026-12-09T00:00:00Z");
    expect(toItemFilter(parseSearchParams({ period: "week" }), now).since?.toISOString()).toBe(
      "2026-12-02T00:00:00.000Z",
    );
    expect(toItemFilter(parseSearchParams({}), now).since).toBeUndefined();
  });

  it("builds links that keep only set values", () => {
    expect(searchHref({ q: "a b", tag: "ии" })).toBe("/search?q=a+b&tag=%D0%B8%D0%B8");
    expect(searchHref({})).toBe("/search");
  });
});
