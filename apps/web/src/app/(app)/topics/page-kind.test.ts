import { describe, expect, it } from "vitest";
import { factDate, groupByKind, stripHistory } from "./page-kind";

describe("page kinds", () => {
  it("groups root pages by kind, keeping order", () => {
    const g = groupByKind([
      { id: "a", kind: "topic" as const },
      { id: "b", kind: "project" as const },
      { id: "c", kind: "topic" as const },
    ]);
    expect(g.get("topic")?.map((p) => p.id)).toEqual(["a", "c"]);
    expect(g.get("project")?.map((p) => p.id)).toEqual(["b"]);
    expect(g.get("person")).toBeUndefined();
  });
});

describe("stripHistory", () => {
  it("drops the history section the program appends", () => {
    expect(stripHistory("Текст [1].\n\n## История\n\n- 01.01.2026–02.02.2026: старое")).toBe(
      "Текст [1].",
    );
    expect(stripHistory("## История\n\n- x")).toBe("");
    expect(stripHistory("Без истории")).toBe("Без истории");
  });
});

describe("factDate", () => {
  const now = new Date("2026-12-17T08:00:00Z");
  it("omits the current year", () => {
    expect(factDate(new Date("2026-03-10T00:00:00Z"), "Asia/Tashkent", now)).toBe("10 мар.");
    expect(factDate(new Date("2025-03-10T00:00:00Z"), "Asia/Tashkent", now)).toBe(
      "10 мар. 2025 г.",
    );
  });
});
