import { describe, expect, it } from "vitest";
import { filterPeople, introRequestLink } from "./filter";

const p = (name: string, extra: Partial<Parameters<typeof filterPeople>[0][number]> = {}) => ({
  name,
  aliases: [],
  notes: null,
  howMet: null,
  tags: [],
  knownDirectly: true,
  ...extra,
});

describe("filterPeople", () => {
  const people = [
    p("Анна Смирнова", { notes: "дизайнер" }),
    p("Олег", { aliases: ["Алёша"], knownDirectly: false }),
    p("Марат", { tags: ["инвестор"], knownDirectly: false }),
  ];

  it("matches name, other names, notes and tags, ignoring case and ё", () => {
    expect(filterPeople(people, "ДИЗАЙН", "all").map((x) => x.name)).toEqual(["Анна Смирнова"]);
    expect(filterPeople(people, "алеша", "all").map((x) => x.name)).toEqual(["Олег"]);
    expect(filterPeople(people, "инвест", "all").map((x) => x.name)).toEqual(["Марат"]);
  });

  it("narrows by how the user knows them", () => {
    expect(filterPeople(people, "", "direct")).toHaveLength(1);
    expect(filterPeople(people, "", "through")).toHaveLength(2);
  });
});

describe("introRequestLink", () => {
  it("prefills a Telegram share with the request", () => {
    const link = introRequestLink("Анна", "Марат");
    expect(link.startsWith("https://t.me/share/url?")).toBe(true);
    expect(decodeURIComponent(link)).toContain("познакомить меня с Марат");
  });
});
