import { describe, expect, it } from "vitest";
import { pageHealth } from "./health";

const page = (id: string) => ({ id, title: id.toUpperCase() });

describe("pageHealth", () => {
  it("counts a page with several problems once", () => {
    const h = pageHealth(
      {
        updated: [],
        contradictions: [page("a")],
        stale: [
          { ...page("a"), writtenAt: new Date() },
          { ...page("b"), writtenAt: new Date() },
        ],
        thin: [],
      },
      10,
    );
    expect(h.score).toBe(80);
    expect(h.checks.map((c) => c.pages.map((p) => p.id))).toEqual([["a"], ["a", "b"]]);
  });

  it("is full with no pages or no problems, and shows a few pages per check", () => {
    expect(pageHealth({ updated: [], contradictions: [], stale: [], thin: [] }, 0)).toEqual({
      score: 100,
      checks: [],
    });
    const thin = ["a", "b", "c", "d"].map(page);
    const h = pageHealth({ updated: [], contradictions: [], stale: [], thin }, 4, 3);
    expect(h.score).toBe(0);
    expect(h.checks[0]?.pages).toHaveLength(3);
  });
});
