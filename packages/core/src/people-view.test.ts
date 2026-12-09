import { describe, expect, it } from "vitest";
import { buildFamilyTree, type GraphInput, graphView, groupOf, ME_ID } from "./people-view";

const node = (id: string, name: string, extra: Partial<GraphInput["nodes"][number]> = {}) => ({
  id,
  name,
  relationToMe: null,
  tags: [],
  knownDirectly: true,
  ...extra,
});

describe("groupOf", () => {
  it("uses the relation first, then contact groups", () => {
    expect(groupOf({ relationToMe: "Brother", tags: [] })).toBe("family");
    expect(groupOf({ relationToMe: null, tags: ["Работа"] })).toBe("work");
    expect(groupOf({ relationToMe: null, tags: ["Друзья"] })).toBe("friends");
    expect(groupOf({ relationToMe: null, tags: [] })).toBe("other");
  });
});

describe("graphView", () => {
  it("adds a virtual centre when the user has no card and dedupes edges", () => {
    const view = graphView({
      selfPersonId: null,
      nodes: [node("a", "Аня"), node("b", "Боря", { knownDirectly: false })],
      edges: [
        { from: "a", to: "b", relation: "коллега" },
        { from: "b", to: "a", relation: "коллега" },
      ],
    });
    expect(view.nodes[0]).toMatchObject({ id: ME_ID, group: "me" });
    expect(view.edges).toEqual([
      { from: "a", to: "b", label: "коллега" },
      { from: ME_ID, to: "a", label: null },
    ]);
  });

  it("centres on the user's own card", () => {
    const view = graphView({
      selfPersonId: "me1",
      nodes: [node("me1", "Шукур"), node("s", "Сын", { relationToMe: "Son" })],
      edges: [],
    });
    expect(view.nodes.find((n) => n.id === "me1")?.group).toBe("me");
    expect(view.edges).toEqual([{ from: "me1", to: "s", label: "сын" }]);
  });
});

describe("buildFamilyTree", () => {
  it("places people by relation to me and along family ties", () => {
    const tree = buildFamilyTree({
      selfPersonId: "me",
      nodes: [
        node("me", "Я сам"),
        node("mom", "Мама", { relationToMe: "Mother" }),
        node("bro", "Алишер", { relationToMe: "брат" }),
        node("nephew", "Тимур"),
        node("aunt", "Зарина", { tags: ["Семья"] }),
      ],
      edges: [{ from: "bro", to: "nephew", relation: "Son" }],
    });
    expect(tree.rows.map((r) => [r.generation, r.people.map((p) => p.name)])).toEqual([
      [-1, ["Мама"]],
      [0, ["Я сам", "Алишер"]],
      [1, ["Тимур"]],
    ]);
    expect(tree.rows[2]?.people[0]?.caption).toBe("сын · Алишер");
    expect(tree.family.map((p) => p.name)).toEqual(["Зарина"]);
  });

  it("works without the user's own card", () => {
    const tree = buildFamilyTree({
      selfPersonId: null,
      nodes: [node("d", "Дочь", { relationToMe: "дочь" })],
      edges: [],
    });
    expect(tree.rows).toEqual([
      {
        generation: 1,
        title: "Дети и племянники",
        people: [{ id: "d", name: "Дочь", caption: "дочь", isMe: false }],
      },
    ]);
  });
});
