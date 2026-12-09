import { claimDueReminders, type Database, releaseReminder } from "@recall/db";
import type { Logger } from "@recall/observability";
import type { InlineButtons, SendMessage } from "./telegram-send";

const PREVIEW_CHARS = 600;

export function reminderText(r: { title: string | null; text: string | null }): string {
  const body = r.text && r.text !== r.title ? `\n\n${r.text.slice(0, PREVIEW_CHARS)}` : "";
  return `⏰ Напоминание: ${r.title ?? "запись"}${body}`;
}

/** Done / later buttons; the bot handles `rem:<action>:<reminder id>`. */
export function reminderButtons(reminderId: string): InlineButtons {
  return [
    [
      { text: "✅ Готово", data: `rem:done:${reminderId}` },
      { text: "Через час", data: `rem:hour:${reminderId}` },
      { text: "Завтра", data: `rem:day:${reminderId}` },
    ],
  ];
}

/** "11 дек., 09:00" in the user's zone, for the "I'll remind you" confirmation. */
export function formatWhen(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(at);
}

/** Sends every due reminder; a failed send is released and retried on the next run. */
export async function deliverDueReminders(
  deps: { db: Database; sendMessage: SendMessage; logger: Logger },
  now = new Date(),
): Promise<number> {
  let sent = 0;
  for (const reminder of await claimDueReminders(deps.db, now)) {
    if (reminder.telegramId === null) continue; // web-only user: nothing to send to yet
    try {
      await deps.sendMessage(
        reminder.telegramId,
        reminderText(reminder),
        reminderButtons(reminder.reminderId),
      );
      sent += 1;
    } catch (err) {
      deps.logger.warn(
        { err, reminderId: reminder.reminderId },
        "reminder send failed, will retry",
      );
      await releaseReminder(deps.db, reminder.reminderId);
    }
  }
  return sent;
}
