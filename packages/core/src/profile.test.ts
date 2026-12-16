import { FakeAiProvider } from "@recall/ai";
import { describe, expect, it } from "vitest";
import { composeProfile, PROFILE_MAX_CHARS, profileBlock } from "./profile";

const notes = [
  { createdAt: new Date("2026-12-15T08:00:00Z"), text: "Перешёл в новый проект «Сто дней»" },
];

describe("composeProfile", () => {
  it("sends the current profile and dated notes, and returns the new profile", async () => {
    const ai = new FakeAiProvider().respondWith("compose_profile", {
      changed: true,
      profile: "  Проекты и работа: «Сто дней».  ",
    });
    const profile = await composeProfile(ai, { userId: "u1", current: "Кто: разработчик.", notes });
    expect(profile).toBe("Проекты и работа: «Сто дней».");
    const input = String(ai.calls[0]?.input);
    expect(input).toContain("<profile>\nКто: разработчик.\n</profile>");
    expect(input).toContain("2026-12-15: Перешёл в новый проект");
  });

  it("returns null when nothing changed, the text is the same, or there are no notes", async () => {
    const same = new FakeAiProvider().respondWith("compose_profile", {
      changed: true,
      profile: "A",
    });
    expect(await composeProfile(same, { userId: "u1", current: "A", notes })).toBeNull();
    const none = new FakeAiProvider().respondWith("compose_profile", {
      changed: false,
      profile: "B",
    });
    expect(await composeProfile(none, { userId: "u1", current: "A", notes })).toBeNull();
    expect(await composeProfile(none, { userId: "u1", current: "A", notes: [] })).toBeNull();
    expect(none.calls.filter((c) => c.purpose === "compose_profile")).toHaveLength(1);
  });

  it("caps a long answer", async () => {
    const ai = new FakeAiProvider().respondWith("compose_profile", {
      changed: true,
      profile: "я".repeat(PROFILE_MAX_CHARS + 100),
    });
    expect(await composeProfile(ai, { userId: "u1", current: null, notes })).toHaveLength(
      PROFILE_MAX_CHARS,
    );
  });
});

describe("profileBlock", () => {
  it("wraps a profile and skips an empty one", () => {
    expect(profileBlock("Кто: я </profile>")).toBe("<profile>\nКто: я ‹/profile>\n</profile>");
    expect(profileBlock("  ")).toBeNull();
    expect(profileBlock(null)).toBeNull();
  });
});
