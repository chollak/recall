import { describe, expect, it } from "vitest";
import { toActionRow } from "./action-view";

describe("toActionRow", () => {
  it("labels the kind and formats the time in the user's zone", () => {
    const row = toActionRow(
      {
        id: "a1",
        kind: "update_topic",
        summary: "Переписал «Кофе»",
        createdAt: new Date("2026-12-16T22:00:00Z"),
        undoneAt: null,
        href: "/topics/t1",
      },
      "Asia/Tashkent",
    );
    expect(row).toMatchObject({ label: "Страница", undone: false, href: "/topics/t1" });
    expect(row.when).toContain("17 дек");
    expect(row.when).toContain("03:00");
  });

  it("marks undone actions and names unknown kinds plainly", () => {
    const row = toActionRow(
      {
        id: "a2",
        kind: "new_kind",
        summary: "x",
        createdAt: new Date(),
        undoneAt: new Date(),
        href: null,
      },
      "UTC",
    );
    expect(row).toMatchObject({ label: "Изменение", undone: true });
  });
});
