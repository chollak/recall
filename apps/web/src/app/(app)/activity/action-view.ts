import type { AiActionView } from "@recall/db";
import type { ActionRowView } from "./action-list";

const LABEL: Record<string, string> = {
  update_topic: "Страница",
  merge_people: "Люди",
};

/** An AI action as a row: a label for its kind and the time in the user's zone. */
export function toActionRow(a: AiActionView, timezone: string): ActionRowView {
  return {
    id: a.id,
    summary: a.summary,
    when: a.createdAt.toLocaleString("ru-RU", {
      timeZone: timezone,
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }),
    label: LABEL[a.kind] ?? "Изменение",
    href: a.href,
    undone: a.undoneAt !== null,
  };
}
