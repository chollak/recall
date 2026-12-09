"use client";

import Link from "next/link";
import { type PointerEvent, useMemo, useRef, useState, type WheelEvent } from "react";

export interface GraphNodeView {
  id: string;
  name: string;
  group: "me" | "family" | "friends" | "work" | "other";
  caption: string | null;
  x: number;
  y: number;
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

export function PeopleGraph({
  nodes,
  edges,
}: {
  nodes: GraphNodeView[];
  edges: { from: string; to: string; label: string | null }[];
}) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, scale: 1 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(0);
  const svg = useRef<SVGSVGElement>(null);

  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const visible = nodes.filter((n) => n.group === "me" || !hidden.has(n.group));
  const visibleIds = new Set(visible.map((n) => n.id));
  const shownEdges = edges.filter((e) => visibleIds.has(e.from) && visibleIds.has(e.to));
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
    const xs = nodes.map((n) => n.x);
    const ys = nodes.map((n) => n.y);
    const pad = 60;
    const minX = Math.min(...xs, 0) - pad;
    const minY = Math.min(...ys, 0) - pad;
    return { minX, minY, w: Math.max(...xs, 0) + pad - minX, h: Math.max(...ys, 0) + pad - minY };
  }, [nodes]);

  // Screen pixels → SVG units, so drags follow the finger at any zoom.
  const unitsPerPixel = () => {
    const rect = svg.current?.getBoundingClientRect();
    if (!rect) return 1;
    return Math.max(bounds.w / rect.width, bounds.h / rect.height) / view.scale;
  };

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved.current = 0;
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const next = { x: e.clientX, y: e.clientY };
    if (pointers.current.size === 1) {
      const k = unitsPerPixel();
      moved.current += Math.abs(next.x - prev.x) + Math.abs(next.y - prev.y);
      if (moved.current > 6) e.currentTarget.setPointerCapture(e.pointerId);
      setView((v) => ({ ...v, x: v.x - (next.x - prev.x) * k, y: v.y - (next.y - prev.y) * k }));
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

  const w = bounds.w / view.scale;
  const h = bounds.h / view.scale;
  const cx = bounds.minX + bounds.w / 2 + view.x;
  const cy = bounds.minY + bounds.h / 2 + view.y;
  const showAllNames = view.scale >= 1.4 || visible.length <= 40;
  const chosen = selected ? byId.get(selected) : undefined;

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
                style={{ background: off ? "#d4d4d4" : COLOR[g] }}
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
          <g stroke="#a3a3a3" strokeOpacity={0.45}>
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
                  strokeWidth={lit ? 2.5 : 1}
                  strokeOpacity={selected && !lit ? 0.15 : lit ? 0.9 : 0.45}
                />
              );
            })}
          </g>
          {visible.map((n) => {
            const faded = selected !== null && n.id !== selected && !neighbours.has(n.id);
            const named =
              showAllNames || n.group === "me" || n.id === selected || neighbours.has(n.id);
            const r = n.group === "me" ? 14 : 9;
            return (
              // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a <button>.
              <g
                key={n.id}
                role="button"
                tabIndex={0}
                aria-label={n.name}
                transform={`translate(${n.x} ${n.y})`}
                opacity={faded ? 0.25 : 1}
                className="cursor-pointer"
                onClick={(e) => {
                  e.stopPropagation();
                  if (moved.current < 6) setSelected(n.id === selected ? null : n.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") setSelected(n.id);
                }}
              >
                <circle r={r + 10} fill="transparent" />
                <circle
                  r={r}
                  fill={COLOR[n.group]}
                  stroke="white"
                  strokeWidth={n.id === selected ? 4 : 2}
                />
                {named && (
                  <text
                    y={r + 13}
                    textAnchor="middle"
                    fontSize={11}
                    className="fill-neutral-800"
                    paintOrder="stroke"
                    stroke="white"
                    strokeWidth={3}
                  >
                    {n.name.length > 22 ? `${n.name.slice(0, 21)}…` : n.name}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <div className="absolute right-3 top-3 flex flex-col gap-1.5">
          {[
            { label: "Приблизить", text: "+", f: 1.3 },
            { label: "Отдалить", text: "−", f: 1 / 1.3 },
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
              {[chosen.caption, `связей: ${neighbours.size}`].filter(Boolean).join(" · ")}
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
          Нажмите на человека, чтобы увидеть его связи. Двигайте пальцем, разводите двумя для зума.
        </p>
      )}
    </div>
  );
}

function clamp(scale: number): number {
  return Math.min(6, Math.max(0.3, scale));
}
