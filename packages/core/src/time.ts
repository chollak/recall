/** Offset of `timeZone` from UTC at `instant`, in minutes (Tashkent: +300). */
function offsetMinutes(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return Math.round((asUtc - instant.getTime()) / 60_000);
}

/**
 * "2026-12-12T09:00" as wall-clock time in `timeZone` → the UTC instant.
 * Returns null for anything that isn't a valid local date-time.
 */
export function localToUtc(local: string, timeZone: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number) as [number, number, number, number, number, number];
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  if (Number.isNaN(naive) || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  // Two passes settle the offset even across a DST switch.
  let utc = naive - offsetMinutes(new Date(naive), timeZone) * 60_000;
  utc = naive - offsetMinutes(new Date(utc), timeZone) * 60_000;
  return new Date(utc);
}

/** "2026-12-09 02:30, вторник" in the user's zone, for prompts that resolve "завтра в 9". */
export function describeNow(now: Date, timeZone: string): string {
  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(now);
  const weekday = new Intl.DateTimeFormat("ru-RU", { timeZone, weekday: "long" }).format(now);
  return `${date}, ${weekday}`;
}
