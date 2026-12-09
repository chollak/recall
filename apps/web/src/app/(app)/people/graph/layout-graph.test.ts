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

describe("buildScene", () => {
  it("packs people with no ties into one disc per group, outside the tied core", async () => {
    const { buildScene } = await import("./layout-graph");
    const loose = Array.from({ length: 50 }, (_, i) => ({
      id: `o${i}`,
      name: `O${i}`,
      group: "other",
      caption: null,
    }));
    const scene = buildScene({
      centreId: "me",
      nodes: [
        { id: "me", name: "Я", group: "me", caption: null },
        { id: "mom", name: "Мама", group: "family", caption: "мама" },
        { id: "bro", name: "Брат", group: "family", caption: null },
        ...loose,
      ],
      edges: [
        { from: "me", to: "mom", label: "мама" },
        { from: "mom", to: "bro", label: "сын" },
        ...loose.map((n) => ({ from: "me", to: n.id, label: null })),
      ],
    });
    expect(scene.edges).toHaveLength(2);
    expect(scene.clusters).toEqual([expect.objectContaining({ id: "cluster:other", count: 50 })]);
    const cluster = scene.clusters[0];
    const member = scene.nodes.find((n) => n.id === "o0");
    expect(member?.cluster).toBe("cluster:other");
    for (const n of scene.nodes.filter((x) => x.cluster)) {
      expect(dist(n, cluster ?? { x: 0, y: 0 })).toBeLessThanOrEqual(cluster?.r ?? 0);
    }
    const bro = scene.nodes.find((n) => n.id === "bro") ?? { x: 0, y: 0 };
    expect(dist(bro, cluster ?? { x: 0, y: 0 })).toBeGreaterThan(cluster?.r ?? 0);
  });
});
