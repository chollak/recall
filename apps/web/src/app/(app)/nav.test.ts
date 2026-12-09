import { describe, expect, it } from "vitest";
import { isActive, NAV } from "./nav";

describe("isActive", () => {
  it("highlights the feed on the home page and on record pages only", () => {
    expect(isActive("/", "/")).toBe(true);
    expect(isActive("/items/123", "/")).toBe(true);
    expect(isActive("/people", "/")).toBe(false);
  });

  it("highlights a section on its page and its sub-pages", () => {
    expect(isActive("/people", "/people")).toBe(true);
    expect(isActive("/people/42", "/people")).toBe(true);
    expect(isActive("/peoplex", "/people")).toBe(false);
    expect(isActive("/search", "/chat")).toBe(false);
  });

  it("lists each section once", () => {
    expect(new Set(NAV.map((n) => n.href)).size).toBe(NAV.length);
  });
});
