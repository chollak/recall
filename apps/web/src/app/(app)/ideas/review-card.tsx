"use client";

import { useState, useTransition } from "react";
import { decide, saveTake } from "./actions";

export interface ReviewThought {
  id: string;
  title: string;
  body: string;
  quote: string | null;
  sourceTitle: string | null;
  sourceHost: string | null;
  itemId: string;
}

const primary =
  "flex-1 rounded-xl bg-neutral-900 px-4 py-3 text-base font-medium text-white active:scale-[0.98] transition disabled:opacity-50";
const secondary =
  "flex-1 rounded-xl border border-neutral-300 bg-white px-4 py-3 text-base text-neutral-700 active:scale-[0.98] transition hover:bg-neutral-100 disabled:opacity-50";

/**
 * One proposed thought with big thumb-sized buttons. The card folds away at once
 * (the server catches up in the background), so going through ten thoughts feels quick.
 */
export function ReviewCard({ thought }: { thought: ReviewThought }) {
  const [done, setDone] = useState<null | "kept" | "dismissed">(null);
  const [writing, setWriting] = useState(false);
  const [pending, start] = useTransition();

  const send = (decision: "kept" | "dismissed") => {
    setDone(decision);
    const form = new FormData();
    form.set("thoughtId", thought.id);
    form.set("decision", decision);
    start(() => decide(form));
  };

  if (done) {
    return (
      <li className="rounded-2xl border border-dashed border-neutral-300 px-4 py-3 text-sm text-neutral-500">
        {done === "kept" ? "✓ Взяли: " : "✕ Пропустили: "}
        <span className="text-neutral-700">{thought.title}</span>
      </li>
    );
  }

  return (
    <li className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm [overflow-wrap:anywhere]">
      <h3 className="text-lg leading-snug font-semibold text-neutral-900">{thought.title}</h3>
      <p className="mt-2 text-[15px] leading-relaxed text-neutral-700">{thought.body}</p>
      {thought.quote && (
        <blockquote className="mt-3 border-l-2 border-amber-300 pl-3 text-sm text-neutral-500 italic">
          {thought.quote}
        </blockquote>
      )}
      <a
        href={`/items/${thought.itemId}`}
        className="mt-3 block truncate text-xs text-neutral-500 hover:text-neutral-900"
      >
        Из: {thought.sourceTitle ?? thought.sourceHost ?? "записи"}
        {thought.sourceHost && thought.sourceTitle ? ` · ${thought.sourceHost}` : ""}
      </a>

      {writing ? (
        <form
          action={(form) => {
            setDone("kept");
            start(() => saveTake(form));
          }}
          className="mt-4 flex flex-col gap-2"
        >
          <input type="hidden" name="thoughtId" value={thought.id} />
          <textarea
            name="take"
            required
            rows={3}
            // biome-ignore lint/a11y/noAutofocus: the person just asked to write
            autoFocus
            placeholder="Согласны? Где это пригодится? Что было у вас?"
            className="w-full rounded-xl border border-neutral-300 bg-neutral-50 p-3 text-base outline-none focus:border-neutral-500"
          />
          <div className="flex gap-2">
            <button type="submit" disabled={pending} className={primary}>
              Сохранить мнение
            </button>
            <button type="button" onClick={() => setWriting(false)} className={secondary}>
              Отмена
            </button>
          </div>
        </form>
      ) : (
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <div className="flex flex-1 gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => send("kept")}
              className={primary}
            >
              ✓ Беру
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => send("dismissed")}
              className={secondary}
            >
              Мимо
            </button>
          </div>
          <button
            type="button"
            onClick={() => setWriting(true)}
            className={`${secondary} sm:flex-none`}
          >
            💬 Моё мнение
          </button>
        </div>
      )}
    </li>
  );
}
