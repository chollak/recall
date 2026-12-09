import { FakeAiProvider } from "@recall/ai";
import { describe, expect, it } from "vitest";
import { briefQuestion, composeBrief, dueBriefDay, localClock } from "./brief";

const thought = {
  title: "Сжатие важнее хранения",
  body: "Польза в сути, а не в архиве.",
  userTake: "так и есть",
  createdAt: new Date("2026-11-12T10:00:00Z"),
  source: { title: "Хабр" },
};

describe("brief", () => {
  it("knows the local day and the morning window", () => {
    const now = new Date("2026-12-10T04:30:00Z"); // 09:30 in Tashkent
    expect(localClock(now, "Asia/Tashkent")).toEqual({ day: "2026-12-10", hour: 9 });
    expect(dueBriefDay(now, "Asia/Tashkent", 9)).toBe("2026-12-10");
    expect(dueBriefDay(now, "Asia/Tashkent", 10)).toBeNull();
    expect(dueBriefDay(new Date("2026-12-10T07:30:00Z"), "Asia/Tashkent", 9)).toBeNull();
  });

  it("composes thoughts, the question and the waiting count", () => {
    const text = composeBrief({
      thoughts: [thought],
      question: "Где вы это примените?",
      pending: 4,
      timeZone: "Asia/Tashkent",
    });
    expect(text).toContain("Одна ваша мысль");
    expect(text).toContain("1. Сжатие важнее хранения\nПольза в сути, а не в архиве.");
    expect(text).toContain("Вы тогда сказали: так и есть");
    expect(text).toContain("(из «Хабр», 12 нояб.)");
    expect(text).toContain("🤔 Вопрос дня: Где вы это примените?");
    expect(text).toContain("Ещё 4 мысли ждут решения");
    expect(composeBrief({ thoughts: [], question: null, pending: 5, timeZone: "UTC" })).toContain(
      "5 мыслей",
    );
  });

  it("asks one question, and survives an AI failure", async () => {
    const ai = new FakeAiProvider().respondWith("brief_question", {
      question: " Что сжать сегодня? ",
    });
    expect(await briefQuestion(ai, { userId: "u", thoughts: [thought] })).toBe(
      "Что сжать сегодня?",
    );
    expect(
      await briefQuestion(new FakeAiProvider(), { userId: "u", thoughts: [thought] }),
    ).toBeNull();
    expect(await briefQuestion(ai, { userId: "u", thoughts: [] })).toBeNull();
  });
});
