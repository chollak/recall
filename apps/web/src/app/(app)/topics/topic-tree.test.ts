import { describe, expect, it } from "vitest";
import { breadcrumbs, buildTopicTree, sourcesLabel } from "./topic-tree";

const t = (id: string, parentId: string | null, title = id) => ({ id, parentId, title });

describe("buildTopicTree", () => {
  it("nests pages, sorts by title and survives missing parents and loops", () => {
    const tree = buildTopicTree([
      t("c", "a", "Скоринг"),
      t("b", "a", "Глоссарий"),
      t("a", null, "Service-credit"),
      t("x", "gone", "Маркетинг"),
      t("l1", "l2"),
      t("l2", "l1"),
    ]);
    expect(tree.map((n) => n.title)).toEqual(["Маркетинг", "l2", "Service-credit"]);
    expect(tree[2]?.children.map((n) => n.title)).toEqual(["Глоссарий", "Скоринг"]);
    expect(tree[1]?.children.map((n) => n.id)).toEqual(["l1"]);
  });
});

describe("breadcrumbs", () => {
  it("returns the chain of parents", () => {
    const list = [t("a", null), t("b", "a"), t("c", "b")];
    expect(breadcrumbs(list, "c").map((x) => x.id)).toEqual(["a", "b"]);
    expect(breadcrumbs(list, "a")).toEqual([]);
  });
});

describe("sourcesLabel", () => {
  it("declines the word", () => {
    expect([1, 3, 5, 11, 21, 22].map(sourcesLabel)).toEqual([
      "1 источник",
      "3 источника",
      "5 источников",
      "11 источников",
      "21 источник",
      "22 источника",
    ]);
  });
});
