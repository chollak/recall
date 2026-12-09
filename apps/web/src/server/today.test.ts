import { describe, expect, it } from "vitest";
import { dayKey, pickResurfaced, splitReminders } from "./today";

describe("splitReminders", () => {
  const tz = "Asia/Tashkent"; // UTC+5
  const now = new Date("2026-12-09T10:00:00Z"); // 15:00 local
  const r = (iso: string) => ({ remindAt: new Date(iso) });

  it("puts overdue and later-today reminders in today, by local day", () => {
    const list = [
      r("2026-12-08T09:00:00Z"), // yesterday
      r("2026-12-09T18:00:00Z"), // 23:00 local, still today
      r("2026-12-09T19:30:00Z"), // 00:30 local tomorrow
    ];
    const { today, later } = splitReminders(list, now, tz);
    expect(today).toEqual([list[0], list[1]]);
    expect(later).toEqual([list[2]]);
  });

  it("caps the later list", () => {
    const list = ["10", "11", "12", "13"].map((d) => r(`2026-12-${d}T06:00:00Z`));
    expect(splitReminders(list, now, tz, 2).later).toHaveLength(2);
  });

  it("formats the day key as sortable text", () => {
    expect(dayKey(new Date("2026-01-05T23:00:00Z"), tz)).toBe("2026-01-06");
  });
});

describe("pickResurfaced", () => {
  it("skips this week's own records and repeats, and says why", () => {
    const recent = [
      { id: "a", title: "Бюджет" },
      { id: "b", title: "Хостинг" },
    ];
    const related = new Map([
      [
        "a",
        [
          { id: "b", title: "Хостинг" },
          { id: "x", title: "Старое" },
        ],
      ],
      [
        "b",
        [
          { id: "x", title: "Старое" },
          { id: "y", title: null },
        ],
      ],
    ]);
    expect(pickResurfaced(recent, related)).toEqual([
      { id: "x", title: "Старое", because: "Бюджет" },
      { id: "y", title: "Без названия", because: "Хостинг" },
    ]);
  });
});
