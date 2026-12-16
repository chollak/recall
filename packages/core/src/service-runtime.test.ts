import { describe, expect, it, vi } from "vitest";
import { runInOrder } from "./service-runtime";

describe("runInOrder", () => {
  it("runs every step in order and logs a failed one without stopping", async () => {
    const calls: string[] = [];
    const logger = { error: vi.fn() };
    await runInOrder(
      [
        async () => calls.push("bot"),
        async () => {
          throw new Error("boom");
        },
        async () => calls.push("db"),
      ],
      logger,
    );
    expect(calls).toEqual(["bot", "db"]);
    expect(logger.error).toHaveBeenCalledOnce();
  });
});
