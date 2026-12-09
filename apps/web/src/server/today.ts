/** Calendar day of `at` in `timezone`, as `YYYY-MM-DD` (sorts and compares as text). */
export function dayKey(at: Date, timezone: string): string {
  return at.toLocaleDateString("en-CA", { timeZone: timezone });
}

/**
 * Splits pending reminders (sorted by time) into what is due today or overdue,
 * and the next few after today, by the user's calendar day.
 */
export function splitReminders<T extends { remindAt: Date }>(
  reminders: T[],
  now: Date,
  timezone: string,
  laterLimit = 3,
): { today: T[]; later: T[] } {
  const today = dayKey(now, timezone);
  const due = reminders.filter((r) => dayKey(r.remindAt, timezone) <= today);
  const later = reminders.filter((r) => dayKey(r.remindAt, timezone) > today);
  return { today: due, later: later.slice(0, laterLimit) };
}

/**
 * Older records worth a second look: those related to this week's captures,
 * excluding the captures themselves, each once, with the capture that brought it up.
 */
export function pickResurfaced(
  recent: { id: string; title: string }[],
  relatedByItem: Map<string, { id: string; title: string | null }[]>,
  limit = 3,
): { id: string; title: string; because: string }[] {
  const seen = new Set(recent.map((r) => r.id));
  const picked: { id: string; title: string; because: string }[] = [];
  for (const item of recent) {
    for (const rel of relatedByItem.get(item.id) ?? []) {
      if (picked.length >= limit) return picked;
      if (seen.has(rel.id)) continue;
      seen.add(rel.id);
      picked.push({ id: rel.id, title: rel.title ?? "Без названия", because: item.title });
    }
  }
  return picked;
}
