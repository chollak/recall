import { describe, expect, it } from "vitest";
import { seeOther } from "./redirect";

describe("seeOther", () => {
  it("redirects with a relative location, never to the internal host", () => {
    const res = seeOther("/import?created=2");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/import?created=2");
  });

  it("refuses anything that is not a path on this site", () => {
    expect(() => seeOther("https://evil.example")).toThrow();
    expect(() => seeOther("//evil.example")).toThrow();
  });
});
