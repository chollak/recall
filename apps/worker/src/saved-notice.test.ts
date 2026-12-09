import { describe, expect, it } from "vitest";
import { savedNotice } from "./saved-notice";

describe("savedNotice", () => {
  it("lists title, hashtags, folder and people", () => {
    expect(
      savedNotice({
        title: "Состав команды",
        tags: ["команда", "credits team"],
        para: "project",
        people: ["Азиз", "Дилшод"],
      }),
    ).toBe(
      "✅ Сохранено: Состав команды\n#команда #credits_team\nПапка: Проекты\nЛюди: Азиз, Дилшод",
    );
  });

  it("leaves out empty parts", () => {
    expect(savedNotice({ title: "Идея", tags: [], para: null })).toBe("✅ Сохранено: Идея");
  });
});
