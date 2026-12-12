import type { ThoughtView } from "@recall/db";
import { Icon } from "../icons";
import { hostOf, shortDate } from "./thought-view";

/** A kept thought in a list: the claim, a line of body, the take and where it came from. */
export function ThoughtCard({
  thought,
  timezone,
  note,
}: {
  thought: ThoughtView;
  timezone: string;
  /** Small line above the title, e.g. why it is shown today. */
  note?: string | undefined;
}) {
  const host = hostOf(thought.source.url);
  return (
    <li className="[overflow-wrap:anywhere]">
      <a
        href={`/ideas/${thought.id}`}
        className="block rounded-2xl border border-neutral-200 bg-white p-4 transition-colors hover:border-neutral-300"
      >
        {note && <p className="mb-1 text-xs font-medium text-amber-700">{note}</p>}
        <h3 className="leading-snug font-semibold text-neutral-900">{thought.title}</h3>
        <p className="mt-1 line-clamp-2 text-sm text-neutral-600">{thought.body}</p>
        {thought.userTake && (
          <p className="mt-2 flex gap-2 rounded-lg bg-amber-50 px-3 py-1.5 text-sm text-amber-900">
            <Icon name="chat" className="mt-0.5 size-4" />
            <span className="line-clamp-2">{thought.userTake}</span>
          </p>
        )}
        <p className="mt-2 truncate text-xs text-neutral-400">
          {shortDate(thought.createdAt, timezone)}
          {thought.source.title || host ? ` · ${thought.source.title ?? host}` : ""}
        </p>
      </a>
    </li>
  );
}
