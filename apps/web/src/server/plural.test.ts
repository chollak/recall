import { describe, expect, it } from "vitest";
import { plural } from "./plural";

const forms = ["мысль", "мысли", "мыслей"] as const;

describe("plural", () => {
  it("picks the Russian form by the last digits", () => {
    expect(plural(1, forms)).toBe("мысль");
    expect(plural(21, forms)).toBe("мысль");
    expect(plural(3, forms)).toBe("мысли");
    expect(plural(5, forms)).toBe("мыслей");
    expect(plural(11, forms)).toBe("мыслей");
    expect(plural(12, forms)).toBe("мыслей");
    expect(plural(0, forms)).toBe("мыслей");
  });
});
