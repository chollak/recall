import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { runWithContext, withContextFields } from "./context";
import { createLogger } from "./logger";

function capture() {
  const lines: Record<string, unknown>[] = [];
  const destination = new Writable({
    write(chunk, _enc, done) {
      lines.push(JSON.parse(String(chunk)));
      done();
    },
  });
  return { lines, logger: createLogger({ service: "test", destination }) };
}

describe("createLogger", () => {
  it("writes JSON lines with service, level name and ISO time", () => {
    const { lines, logger } = capture();
    logger.info({ count: 2 }, "hello");
    expect(lines[0]).toMatchObject({ service: "test", level: "info", msg: "hello", count: 2 });
    expect(String(lines[0]?.time)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("adds request, user and item ids from the async context", async () => {
    const { lines, logger } = capture();
    await runWithContext({ requestId: "r1", userId: "u1" }, async () => {
      await Promise.resolve();
      withContextFields({ itemId: "i1" }, () => logger.info("inside"));
    });
    logger.info("outside");
    expect(lines[0]).toMatchObject({ request_id: "r1", user_id: "u1", item_id: "i1" });
    expect(lines[1]).not.toHaveProperty("request_id");
  });

  it("redacts secrets", () => {
    const { lines, logger } = capture();
    logger.info({ cfg: { token: "s3cret", apiKey: "k" } }, "config");
    expect(lines[0]?.cfg).toEqual({ token: "[redacted]", apiKey: "[redacted]" });
  });

  it("serializes errors with stack", () => {
    const { lines, logger } = capture();
    logger.error({ err: new Error("boom") }, "failed");
    expect(lines[0]?.err).toMatchObject({ type: "Error", message: "boom" });
    const err = lines[0]?.err as { stack?: string } | undefined;
    expect(err?.stack ?? "").toContain("boom");
  });
});
