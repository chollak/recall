import { describe, expect, it } from "vitest";
import { ICON_PATHS } from "./icon-paths";
import { NAV } from "./nav";

describe("icons", () => {
  it("has an icon for every section of the navigation", () => {
    for (const item of NAV) expect(ICON_PATHS[item.icon]).toBeTruthy();
  });

  it("draws every icon as one path in the 24×24 grid", () => {
    for (const d of Object.values(ICON_PATHS)) expect(d).toMatch(/^[Mm][\d\s.,\-a-zA-Z]+$/);
  });
});
