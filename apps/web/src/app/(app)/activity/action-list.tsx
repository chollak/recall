"use client";

import Link from "next/link";
import { useActionState } from "react";
import { type UndoState, undoAiAction } from "./actions";

export interface ActionRowView {
  id: string;
  summary: string;
  /** Already formatted in the user's time zone. */
  when: string;
  label: string;
  href: string | null;
  undone: boolean;
}

function ActionRow({ action }: { action: ActionRowView }) {
  const [state, run, pending] = useActionState<UndoState, FormData>(undoAiAction, null);
  const undone = action.undone || state?.ok === true;
  return (
    <li className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className={undone ? "text-neutral-500 line-through" : "text-neutral-900"}>
            {action.href ? (
              <Link href={action.href} className="hover:underline">
                {action.summary}
              </Link>
            ) : (
              action.summary
            )}
          </p>
          <p className="text-xs text-neutral-500">
            {action.label} · {action.when}
            {undone && " · отменено"}
          </p>
        </div>
        {!undone && (
          <form action={run}>
            <input type="hidden" name="actionId" value={action.id} />
            <button
              type="submit"
              disabled={pending}
              className="min-h-9 shrink-0 rounded-full border border-neutral-300 bg-white px-3.5 text-sm text-neutral-700 transition-colors hover:bg-neutral-100 disabled:opacity-50"
            >
              {pending ? "Отменяю…" : "Отменить"}
            </button>
          </form>
        )}
      </div>
      {state && !state.ok && (
        <p role="status" className="text-sm text-red-700">
          {state.message}
        </p>
      )}
    </li>
  );
}

/** Changes Recall made by itself, each with its own «Отменить». */
export function ActionList({ actions }: { actions: ActionRowView[] }) {
  return (
    <ul className="flex flex-col divide-y divide-neutral-100 rounded-2xl border border-neutral-200 bg-white">
      {actions.map((a) => (
        <ActionRow key={a.id} action={a} />
      ))}
    </ul>
  );
}
