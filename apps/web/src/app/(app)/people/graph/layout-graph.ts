export interface Point {
  x: number;
  y: number;
}

/**
 * A small force layout: edges pull, every pair pushes, the centre node stays put.
 * Deterministic (starts on a spiral), so the server and tests see the same picture.
 */
export function layoutGraph(
  ids: string[],
  edges: { from: string; to: string }[],
  centreId: string | null,
  iterations = 250,
): Map<string, Point> {
  const n = ids.length;
  const index = new Map(ids.map((id, i) => [id, i]));
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  ids.forEach((_, i) => {
    const angle = i * 2.399963; // golden angle
    const r = 30 * Math.sqrt(i + 1);
    xs[i] = r * Math.cos(angle);
    ys[i] = r * Math.sin(angle);
  });
  const centre = centreId === null ? -1 : (index.get(centreId) ?? -1);
  if (centre >= 0) {
    xs[centre] = 0;
    ys[centre] = 0;
  }
  const links = edges
    .map((e) => [index.get(e.from), index.get(e.to)] as const)
    .filter((l): l is readonly [number, number] => l[0] !== undefined && l[1] !== undefined);
  const ideal = 120;
  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  for (let step = 0; step < iterations; step++) {
    const heat = 1 - step / iterations;
    dx.fill(0);
    dy.fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let vx = (xs[i] ?? 0) - (xs[j] ?? 0);
        let vy = (ys[i] ?? 0) - (ys[j] ?? 0);
        let d2 = vx * vx + vy * vy;
        if (d2 < 0.01) {
          vx = 0.1 * (i - j);
          vy = 0.1;
          d2 = vx * vx + vy * vy;
        }
        const f = (ideal * ideal) / d2;
        dx[i] = (dx[i] ?? 0) + vx * f;
        dy[i] = (dy[i] ?? 0) + vy * f;
        dx[j] = (dx[j] ?? 0) - vx * f;
        dy[j] = (dy[j] ?? 0) - vy * f;
      }
    }
    for (const [a, b] of links) {
      const vx = (xs[a] ?? 0) - (xs[b] ?? 0);
      const vy = (ys[a] ?? 0) - (ys[b] ?? 0);
      const d = Math.sqrt(vx * vx + vy * vy) || 1;
      const f = d / ideal;
      dx[a] = (dx[a] ?? 0) - vx * f;
      dy[a] = (dy[a] ?? 0) - vy * f;
      dx[b] = (dx[b] ?? 0) + vx * f;
      dy[b] = (dy[b] ?? 0) + vy * f;
    }
    const maxMove = 40 * heat + 1;
    for (let i = 0; i < n; i++) {
      if (i === centre) continue;
      // Gentle pull to the middle keeps loose people from drifting away.
      const gx = (dx[i] ?? 0) - (xs[i] ?? 0) * 0.02;
      const gy = (dy[i] ?? 0) - (ys[i] ?? 0) * 0.02;
      const len = Math.sqrt(gx * gx + gy * gy) || 1;
      const move = Math.min(len, maxMove);
      xs[i] = (xs[i] ?? 0) + (gx / len) * move;
      ys[i] = (ys[i] ?? 0) + (gy / len) * move;
    }
  }
  return new Map(ids.map((id, i) => [id, { x: xs[i] ?? 0, y: ys[i] ?? 0 }]));
}

export interface SceneInput<G extends string = string> {
  nodes: { id: string; name: string; group: G; caption: string | null }[];
  edges: { from: string; to: string; label: string | null }[];
  centreId: string | null;
}
export interface SceneNode {
  id: string;
  x: number;
  y: number;
  /** Null for people with ties; else the cluster they sit in. */
  cluster: string | null;
}
export interface SceneCluster<G extends string = string> {
  id: string;
  group: G;
  count: number;
  x: number;
  y: number;
  r: number;
}

/** Spacing between dots inside a cluster. */
export const CLUSTER_STEP = 10;

/**
 * Lays the people out for the graph screen. People with ties (to each other, or a relation to the
 * user) go through the force layout around the user. Everyone else would only be a spoke from the
 * user, so they are packed into one disc per group and placed in a ring outside.
 */
export function buildScene<G extends string>(
  input: SceneInput<G>,
): {
  nodes: SceneNode[];
  clusters: SceneCluster<G>[];
  edges: SceneInput["edges"];
} {
  const { centreId } = input;
  const tied = new Set<string>();
  for (const e of input.edges) {
    const touchesCentre = e.from === centreId || e.to === centreId;
    if (touchesCentre && !e.label) continue;
    tied.add(e.from);
    tied.add(e.to);
  }
  if (centreId) tied.add(centreId);
  const edges = input.edges.filter((e) => tied.has(e.from) && tied.has(e.to));
  const core = input.nodes.filter((n) => tied.has(n.id));
  const pos = layoutGraph(
    core.map((n) => n.id),
    edges,
    centreId,
  );
  const nodes: SceneNode[] = core.map((n) => ({
    id: n.id,
    cluster: null,
    ...(pos.get(n.id) ?? { x: 0, y: 0 }),
  }));

  const loose = new Map<G, string[]>();
  for (const n of input.nodes) {
    if (tied.has(n.id)) continue;
    const list = loose.get(n.group) ?? [];
    list.push(n.id);
    loose.set(n.group, list);
  }
  let reach = 0;
  for (const n of nodes) reach = Math.max(reach, Math.hypot(n.x, n.y));
  const groups = [...loose.entries()].sort((a, b) => b[1].length - a[1].length);
  const clusters: SceneCluster<G>[] = [];
  groups.forEach(([group, ids], k) => {
    const r = CLUSTER_STEP * Math.sqrt(ids.length) + 18;
    // One cluster sits below the core; several share a ring around it.
    const angle = Math.PI / 2 + (2 * Math.PI * k) / groups.length;
    const dist =
      (core.length > 1 ? reach + 70 : 0) + (core.length > 1 || groups.length > 1 ? r + 20 : 0);
    const cx = dist * Math.cos(angle);
    const cy = dist * Math.sin(angle);
    clusters.push({ id: `cluster:${group}`, group, count: ids.length, x: cx, y: cy, r });
    ids.forEach((id, i) => {
      const a = i * 2.399963;
      const d = CLUSTER_STEP * 0.9 * Math.sqrt(i + 0.5);
      nodes.push({
        id,
        cluster: `cluster:${group}`,
        x: cx + d * Math.cos(a),
        y: cy + d * Math.sin(a),
      });
    });
  });
  return { nodes, clusters, edges };
}
