import { describe, expect, it } from "vitest";
import { describeNow, localToUtc } from "./time";

describe("time", () => {
  it("converts wall-clock time in a zone to UTC", () => {
    expect(localToUtc("2026-12-12T09:00", "Asia/Tashkent")?.toISOString()).toBe(
      "2026-12-12T04:00:00.000Z",
    );
    expect(localToUtc("2026-07-01T09:00", "Europe/Berlin")?.toISOString()).toBe(
      "2026-07-01T07:00:00.000Z",
    );
    expect(localToUtc("2026-01-01T09:00", "Europe/Berlin")?.toISOString()).toBe(
      "2026-01-01T08:00:00.000Z",
    );
  });

  it("rejects malformed input", () => {
    expect(localToUtc("завтра", "Asia/Tashkent")).toBeNull();
    expect(localToUtc("2026-13-01T09:00", "Asia/Tashkent")).toBeNull();
  });

  it("describes now in the user's zone", () => {
    expect(describeNow(new Date("2026-12-08T21:30:00Z"), "Asia/Tashkent")).toBe(
      "2026-12-09 02:30, среда",
    );
  });
});
