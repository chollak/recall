"use client";

import Link from "next/link";
import { type PointerEvent, useEffect, useMemo, useRef, useState, type WheelEvent } from "react";

export interface GraphNodeView {
  id: string;
  name: string;
  group: "me" | "family" | "friends" | "work" | "other";
  caption: string | null;
  x: number;
  y: number;
  /** Null for people with ties; else the cluster disc they sit in. */
  cluster: string | null;
  /** Real person card (false for the virtual «Я»). */
  linkable: boolean;
}

const COLOR: Record<GraphNodeView["group"], string> = {
  me: "#f59e0b",
  family: "#f43f5e",
  friends: "#0ea5e9",
  work: "#10b981",
  other: "#a3a3a3",
};
export const GROUP_LABEL: Record<Exclude<GraphNodeView["group"], "me">, string> = {
  family: "Семья",
  friends: "Друзья",
  work: "Работа",
  other: "Остальные",
};

interface View {
  x: number;
  y: number;
  scale: number;
}

export interface GraphClusterView {
  id: string;
  group: GraphNodeView["group"];
  count: number;
  x: number;
  y: number;
  r: number;
}

/** Font size and spacing are given in screen pixels and converted to SVG units. */
const LABEL_PX = 12;
/** On-screen distance between dots in a cloud at which their names fit. */
const NAMES_PX = 58;

export function PeopleGraph({
  nodes,
  clusters,
  edges,
  clusterStep,
}: {
  nodes: GraphNodeView[];
  clusters: GraphClusterView[];
  edges: { from: string; to: string; label: string | null }[];
  clusterStep: number;
}) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, scale: 1 });
  const [box, setBox] = useState({ w: 360, h: 480 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(0);
  const svg = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setBox({ w: entry.contentRect.width, h: entry.contentRect.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const centre = nodes.find((n) => n.group === "me");
  const isShown = (group: string) => group === "me" || !hidden.has(group);
  const visible = nodes.filter((n) => isShown(n.group));
  const visibleIds = new Set(visible.map((n) => n.id));
  const shownEdges = edges.filter((e) => visibleIds.has(e.from) && visibleIds.has(e.to));
  const shownClusters = clusters.filter((c) => isShown(c.group));
  const neighbours = useMemo(() => {
    const set = new Set<string>();
    if (!selected) return set;
    for (const e of edges) {
      if (e.from === selected) set.add(e.to);
      if (e.to === selected) set.add(e.from);
    }
    return set;
  }, [edges, selected]);

  const bounds = useMemo(() => {
    const pad = 50;
    const xs = [0, ...nodes.map((n) => n.x), ...clusters.flatMap((c) => [c.x - c.r, c.x + c.r])];
    const ys = [
      0,
      ...nodes.map((n) => n.y),
      ...clusters.flatMap((c) => [c.y - c.r - 24, c.y + c.r]),
    ];
    const minX = Math.min(...xs) - pad;
    const minY = Math.min(...ys) - pad;
    return { minX, minY, w: Math.max(...xs) + pad - minX, h: Math.max(...ys) + pad - minY };
  }, [nodes, clusters]);

  // SVG units per screen pixel at the current zoom.
  const unit = Math.max(bounds.w / box.w, bounds.h / box.h) / view.scale;
  const pxPerUnit = 1 / unit;

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved.current = 0;
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const next = { x: e.clientX, y: e.clientY };
    if (pointers.current.size === 1) {
      moved.current += Math.abs(next.x - prev.x) + Math.abs(next.y - prev.y);
      if (moved.current > 6) e.currentTarget.setPointerCapture(e.pointerId);
      setView((v) => ({
        ...v,
        x: v.x - (next.x - prev.x) * unit,
        y: v.y - (next.y - prev.y) * unit,
      }));
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.entries()].map(([id, p]) =>
        id === e.pointerId ? next : p,
      );
      const [pa, pb] = [...pointers.current.values()];
      if (a && b && pa && pb) {
        const before = Math.hypot(pa.x - pb.x, pa.y - pb.y) || 1;
        const after = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        moved.current += 10;
        setView((v) => ({ ...v, scale: clamp(v.scale * (after / before)) }));
      }
    }
    pointers.current.set(e.pointerId, next);
  };
  const onPointerUp = (e: PointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
  };
  const onWheel = (e: WheelEvent<SVGSVGElement>) => {
    setView((v) => ({ ...v, scale: clamp(v.scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15)) }));
  };
  const midX = bounds.minX + bounds.w / 2;
  const midY = bounds.minY + bounds.h / 2;
  const zoomTo = (x: number, y: number, r: number) => {
    const fit = Math.max(bounds.w / box.w, bounds.h / box.h);
    // Close enough to read names: a cloud is browsed by panning, like a map.
    const readable = (NAMES_PX * fit) / clusterStep;
    const scale = clamp(Math.max(readable, (fit * Math.min(box.w, box.h)) / (2.3 * r)));
    setView({ x: x - midX, y: y - midY, scale });
  };

  const w = bounds.w / view.scale;
  const h = bounds.h / view.scale;
  const cx = midX + view.x;
  const cy = midY + view.y;
  const fontSize = LABEL_PX * unit;
  // Names inside a cluster appear once dots are far enough apart on screen to fit a word.
  const clusterNames = clusterStep * pxPerUnit >= NAMES_PX - 1;
  const coreCount = nodes.filter((n) => !n.cluster).length;
  const coreNames = coreCount <= 40 || pxPerUnit >= 1.6;
  const chosen = selected ? byId.get(selected) : undefined;
  // Names that would overlap a name already drawn are skipped; the user, the chosen person and
  // their neighbours go first. Boxes are in SVG units at the current zoom.
  const labelled = new Set<string>();
  {
    const boxes: { x1: number; x2: number; y1: number; y2: number }[] = [];
    const rank = (n: GraphNodeView) =>
      n.group === "me" || n.id === selected ? 0 : neighbours.has(n.id) ? 1 : n.cluster ? 3 : 2;
    const wanted = visible
      .filter((n) => rank(n) < 2 || (n.cluster ? clusterNames : coreNames))
      .sort((a, b) => rank(a) - rank(b));
    for (const n of wanted) {
      const text = label(n.name, n.cluster ? 16 : 22);
      const half = (text.length * fontSize * 0.56) / 2;
      const top = n.y + 6 * unit;
      const box = { x1: n.x - half, x2: n.x + half, y1: top, y2: top + fontSize * 1.3 };
      const clash = boxes.some(
        (b) => b.x1 < box.x2 && box.x1 < b.x2 && b.y1 < box.y2 && box.y1 < b.y2,
      );
      if (clash && rank(n) > 0) continue;
      boxes.push(box);
      labelled.add(n.id);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2 text-sm">
        {(Object.keys(GROUP_LABEL) as (keyof typeof GROUP_LABEL)[]).map((g) => {
          const off = hidden.has(g);
          const count = nodes.filter((n) => n.group === g).length;
          if (count === 0) return null;
          return (
            <button
              key={g}
              type="button"
              aria-pressed={!off}
              onClick={() =>
                setHidden((s) => {
                  const next = new Set(s);
                  if (off) next.delete(g);
                  else next.add(g);
                  return next;
                })
              }
              className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 active:scale-[0.98] ${off ? "border-neutral-200 text-neutral-400" : "border-neutral-300 bg-white"}`}
            >
              <span
                className="size-2.5 rounded-full"
                style={{ background: off ? "var(--color-neutral-300)" : COLOR[g] }}
              />
              {GROUP_LABEL[g]} {count}
            </button>
          );
        })}
      </div>
      <div className="relative overflow-hidden rounded-2xl border border-neutral-200 bg-white">
        <svg
          ref={svg}
          role="img"
          aria-label="Граф людей"
          viewBox={`${cx - w / 2} ${cy - h / 2} ${w} ${h}`}
          className="h-[65vh] w-full touch-none select-none"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={onWheel}
          onKeyDown={(e) => {
            if (e.key === "Escape") setSelected(null);
          }}
          onClick={() => {
            if (moved.current < 6) setSelected(null);
          }}
        >
          {shownClusters.map((c) => (
            // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a <button>.
            <g
              key={c.id}
              role="button"
              tabIndex={0}
              aria-label={`${GROUP_LABEL[c.group as keyof typeof GROUP_LABEL] ?? ""}: приблизить`}
              className="cursor-zoom-in outline-none"
              onClick={(e) => {
                e.stopPropagation();
                if (moved.current < 6) zoomTo(c.x, c.y, c.r);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") zoomTo(c.x, c.y, c.r);
              }}
            >
              {centre && (
                <line
                  x1={centre.x}
                  y1={centre.y}
                  // Stops at the cloud's edge so it does not cross the names inside.
                  x2={
                    c.x -
                    ((c.x - centre.x) * c.r) / (Math.hypot(c.x - centre.x, c.y - centre.y) || 1)
                  }
                  y2={
                    c.y -
                    ((c.y - centre.y) * c.r) / (Math.hypot(c.x - centre.x, c.y - centre.y) || 1)
                  }
                  stroke={COLOR[c.group]}
                  strokeOpacity={0.35}
                  strokeWidth={unit * 1.5}
                  strokeDasharray={`${unit * 4} ${unit * 4}`}
                />
              )}
              <circle
                cx={c.x}
                cy={c.y}
                r={c.r}
                fill={COLOR[c.group]}
                fillOpacity={0.07}
                stroke={COLOR[c.group]}
                strokeOpacity={0.3}
                strokeWidth={unit}
              />
              <text
                x={c.x}
                y={c.y - c.r - 8 * unit}
                textAnchor="middle"
                fontSize={fontSize * 1.1}
                fontWeight={600}
                fill="var(--color-neutral-600)"
              >
                {GROUP_LABEL[c.group as keyof typeof GROUP_LABEL] ?? ""} · {c.count}
              </text>
            </g>
          ))}
          <g stroke="var(--color-neutral-400)">
            {shownEdges.map((e) => {
              const a = byId.get(e.from);
              const b = byId.get(e.to);
              if (!a || !b) return null;
              const lit = selected !== null && (e.from === selected || e.to === selected);
              return (
                <line
                  key={`${e.from}-${e.to}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  strokeWidth={(lit ? 2.5 : 1.2) * unit}
                  strokeOpacity={selected && !lit ? 0.15 : lit ? 0.9 : 0.5}
                />
              );
            })}
          </g>
          {visible.map((n) => {
            const faded = selected !== null && n.id !== selected && !neighbours.has(n.id);
            const inCluster = n.cluster !== null;
            const named = labelled.has(n.id);
            // Dots keep a steady size on screen when zoomed in, so names get the room.
            const r = Math.min(
              n.group === "me" ? 12 : inCluster ? 4.5 : 8,
              (n.group === "me" ? 14 : inCluster ? 6 : 9) * unit,
            );
            return (
              // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a <button>.
              <g
                key={n.id}
                role="button"
                tabIndex={0}
                aria-label={n.name}
                transform={`translate(${n.x} ${n.y})`}
                opacity={faded ? 0.2 : 1}
                // Zoomed out, a tap on a cloud zooms into it instead of hitting a random dot.
                pointerEvents={inCluster && !clusterNames && n.id !== selected ? "none" : undefined}
                className="cursor-pointer outline-none"
                onClick={(e) => {
                  e.stopPropagation();
                  if (moved.current < 6) setSelected(n.id === selected ? null : n.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") setSelected(n.id);
                }}
              >
                <circle r={Math.max(r, 14 * unit)} fill="transparent" />
                <circle
                  r={r}
                  fill={COLOR[n.group]}
                  stroke="var(--color-white)"
                  strokeWidth={(n.id === selected ? 3 : 1.5) * unit}
                />
                {named && (
                  <text
                    y={r + fontSize * 1.1}
                    textAnchor="middle"
                    fontSize={fontSize}
                    fill="var(--color-neutral-800)"
                    paintOrder="stroke"
                    stroke="var(--color-white)"
                    strokeWidth={3 * unit}
                    strokeLinejoin="round"
                  >
                    {label(n.name, inCluster ? 16 : 22)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <div className="absolute right-3 top-3 flex flex-col gap-1.5">
          {[
            { label: "Приблизить", text: "+", f: 1.4 },
            { label: "Отдалить", text: "−", f: 1 / 1.4 },
          ].map((b) => (
            <button
              key={b.label}
              type="button"
              aria-label={b.label}
              onClick={() => setView((v) => ({ ...v, scale: clamp(v.scale * b.f) }))}
              className="size-10 rounded-xl border border-neutral-300 bg-white text-lg shadow-sm active:scale-[0.95]"
            >
              {b.text}
            </button>
          ))}
          <button
            type="button"
            aria-label="Показать всех"
            onClick={() => setView({ x: 0, y: 0, scale: 1 })}
            className="size-10 rounded-xl border border-neutral-300 bg-white text-sm shadow-sm active:scale-[0.95]"
          >
            ⤢
          </button>
        </div>
      </div>
      {chosen ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-neutral-200 bg-white p-4">
          <div className="min-w-0">
            <p className="truncate font-medium">{chosen.name}</p>
            <p className="text-sm text-neutral-600">
              {[chosen.caption, neighbours.size > 0 ? `связей: ${neighbours.size}` : null]
                .filter(Boolean)
                .join(" · ") || "Пока без связей"}
            </p>
          </div>
          {chosen.linkable && (
            <Link
              href={`/people/${chosen.id}`}
              className="shrink-0 rounded-xl bg-neutral-900 px-4 py-2.5 text-sm text-white active:scale-[0.98]"
            >
              Открыть
            </Link>
          )}
        </div>
      ) : (
        <p className="text-sm text-neutral-500">
          Нажмите на облако, чтобы приблизить, или на человека, чтобы увидеть его связи.
        </p>
      )}
    </div>
  );
}

function label(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function clamp(scale: number): number {
  return Math.min(40, Math.max(0.5, scale));
}
