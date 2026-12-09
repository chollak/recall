import { describe, expect, it } from "vitest";
import { layoutGraph } from "./layout-graph";

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

describe("layoutGraph", () => {
  it("keeps the centre fixed, linked people closer than unlinked ones, and is deterministic", () => {
    const ids = ["me", "a", "b", "c", "d"];
    const edges = [
      { from: "me", to: "a" },
      { from: "me", to: "b" },
      { from: "a", to: "c" },
    ];
    const pos = layoutGraph(ids, edges, "me");
    expect(pos.get("me")).toEqual({ x: 0, y: 0 });
    const p = (id: string) => pos.get(id) ?? { x: 0, y: 0 };
    expect(dist(p("a"), p("c"))).toBeLessThan(dist(p("b"), p("c")));
    for (const id of ids) {
      expect(Number.isFinite(p(id).x)).toBe(true);
    }
    expect(layoutGraph(ids, edges, "me")).toEqual(pos);
  });

  it("separates many unlinked people", () => {
    const ids = Array.from({ length: 30 }, (_, i) => `p${i}`);
    const pos = [...layoutGraph(ids, [], null).values()];
    let closest = Number.POSITIVE_INFINITY;
    for (let i = 0; i < pos.length; i++) {
      for (let j = i + 1; j < pos.length; j++) {
        closest = Math.min(closest, dist(pos[i] ?? { x: 0, y: 0 }, pos[j] ?? { x: 0, y: 0 }));
      }
    }
    expect(closest).toBeGreaterThan(20);
  });
});
