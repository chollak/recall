import { FakeAiProvider } from "@recall/ai";
import { describe, expect, it } from "vitest";
import { composeDigest, dueDigestWeek } from "./digest";

describe("dueDigestWeek", () => {
  it("is due on Sunday evening in the user's zone and covers the week from Monday", () => {
    // Sunday 2026-12-13 19:30 in Tashkent (UTC+5).
    expect(dueDigestWeek(new Date("2026-12-13T14:30:00Z"), "Asia/Tashkent")).toEqual({
      from: new Date("2026-12-06T19:00:00Z"),
      to: new Date("2026-12-13T14:30:00Z"),
    });
  });

  it("is not due earlier on Sunday or on other days", () => {
    expect(dueDigestWeek(new Date("2026-12-13T13:30:00Z"), "Asia/Tashkent")).toBeNull();
    // Sunday 20:00 UTC is already Monday in Tashkent.
    expect(dueDigestWeek(new Date("2026-12-13T20:00:00Z"), "Asia/Tashkent")).toBeNull();
    expect(dueDigestWeek(new Date("2026-12-13T20:00:00Z"), "UTC")).not.toBeNull();
  });
});

describe("composeDigest", () => {
  it("renders themes with the titles of their records", async () => {
    const ai = new FakeAiProvider().respondWith("weekly_digest", {
      intro: "Неделя про найм и здоровье.",
      themes: [
        { title: "Найм", insight: "Две заметки про одного кандидата.", records: [1, 3, 9] },
        { title: "Сон", insight: "Режим сбивается к выходным.", records: [] },
      ],
      next_step: "Назначь интервью с Азизом.",
    });
    const text = await composeDigest(ai, {
      userId: "u1",
      items: [
        { title: "Кандидат Азиз", summary: "s", kind: "contact" },
        { title: "Сон в пятницу", summary: null, kind: "note" },
        { title: "Вопросы для интервью", summary: "s", kind: "task" },
      ],
    });
    expect(text).toBe(
      [
        "🗓 Итоги недели · записей: 3",
        "",
        "Неделя про найм и здоровье.",
        "",
        "• Найм: Две заметки про одного кандидата.",
        "  (Кандидат Азиз; Вопросы для интервью)",
        "",
        "• Сон: Режим сбивается к выходным.",
        "",
        "👉 Назначь интервью с Азизом.",
      ].join("\n"),
    );
    expect(ai.calls[0]?.purpose).toBe("weekly_digest");
    expect(ai.calls[0]?.input).toContain("<record 3>\nТип: task\nЗаголовок: Вопросы для интервью");
  });
});
