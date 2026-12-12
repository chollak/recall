import { describe, expect, it } from "vitest";
import { composeTopicLint } from "./topic-lint";

describe("composeTopicLint", () => {
  const now = new Date("2026-12-13T14:00:00Z");

  it("lists grown, new, contradicting, stale and thin pages", () => {
    const text = composeTopicLint(
      {
        updated: [
          { title: "Скоринг", created: false },
          { title: "Маркетинг", created: true },
        ],
        contradictions: [{ title: "Скоринг" }],
        stale: [{ title: "PARA", writtenAt: new Date("2026-11-01T14:00:00Z") }],
        thin: [{ title: "Плов" }],
      },
      now,
    );
    expect(text).toBe(
      [
        "🧹 Проверка тем",
        "",
        "📈 Дописаны: «Скоринг»",
        "🌱 Новые темы: «Маркетинг»",
        "⚠️ Есть противоречия, стоит решить, кто прав: «Скоринг»",
        "💤 Давно не обновлялись: «PARA» (42 дн.). Ещё актуально?",
        "🌿 Тонкие темы из одной мысли: «Плов». Добавить материал или забыть?",
      ].join("\n"),
    );
  });

  it("says nothing when there is nothing to say", () => {
    expect(
      composeTopicLint({ updated: [], contradictions: [], stale: [], thin: [] }, now),
    ).toBeNull();
  });
});
