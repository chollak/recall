import { describe, expect, it } from "vitest";
import { checkHealth } from "./health";

describe("checkHealth", () => {
  it("is ok when the database answers", async () => {
    await expect(checkHealth(async () => 1)).resolves.toMatchObject({
      status: "ok",
      checks: { database: "ok" },
    });
  });

  it("is degraded when the database fails", async () => {
    const report = await checkHealth(async () => {
      throw new Error("refused");
    });
    expect(report).toMatchObject({ status: "degraded", checks: { database: "down" } });
  });

  it("is degraded when the database hangs past the timeout", async () => {
    const report = await checkHealth(() => new Promise(() => {}), 20);
    expect(report.checks.database).toBe("down");
  });
});
