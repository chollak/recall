import { describe, expect, it } from "vitest";
import { isActive, NAV } from "./nav";

describe("isActive", () => {
  it("highlights Today on the home page only", () => {
    expect(isActive("/", "/")).toBe(true);
    expect(isActive("/items/123", "/")).toBe(false);
    expect(isActive("/people", "/")).toBe(false);
  });

  it("counts record pages as the library", () => {
    expect(isActive("/items/123", "/library")).toBe(true);
    expect(isActive("/library", "/library")).toBe(true);
    expect(isActive("/inbox", "/library")).toBe(true);
    expect(isActive("/ideas/1", "/ideas")).toBe(true);
  });

  it("highlights a section on its page and its sub-pages", () => {
    expect(isActive("/people", "/people")).toBe(true);
    expect(isActive("/people/42", "/people")).toBe(true);
    expect(isActive("/peoplex", "/people")).toBe(false);
    expect(isActive("/chat", "/search")).toBe(true);
    expect(isActive("/topics/7", "/ideas")).toBe(true);
  });

  it("lists each section once", () => {
    expect(new Set(NAV.map((n) => n.href)).size).toBe(NAV.length);
  });
});
