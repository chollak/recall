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
  const ideal = 90;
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
