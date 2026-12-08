import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { enqueueProcessItem, startQueue } from "./queue";

// Needs a real Postgres: runs in CI (DATABASE_URL points at the service container), skipped locally.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("queue on real Postgres", () => {
  it("keeps one queued job per item", async () => {
    const boss = await startQueue(url as string);
    try {
      const itemId = randomUUID();
      expect(await enqueueProcessItem(boss, itemId)).toBeTruthy();
      expect(await enqueueProcessItem(boss, itemId)).toBeNull();
    } finally {
      await boss.stop({ graceful: false });
    }
  }, 30_000);
});
