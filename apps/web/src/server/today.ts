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
