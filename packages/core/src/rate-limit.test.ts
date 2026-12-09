import { recordAiCall, upsertTelegramUser } from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AI_LIMITS, checkAiLimit, limitMessage } from "./rate-limit";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("checkAiLimit", () => {
  it("allows up to the cap per hour, then says when it frees up", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 970 });
    const other = await upsertTelegramUser(handle.db, { telegramId: 971 });
    const now = new Date();
    const call = (userId: string, purpose: string) =>
      recordAiCall(handle.db, {
        userId,
        purpose,
        model: "fake",
        tokensIn: 1,
        tokensOut: 1,
        costUsd: 0,
        latencyMs: 1,
      });
    for (let i = 0; i < AI_LIMITS.chat.max - 1; i += 1) await call(user.id, "chat_answer");
    await call(user.id, "analyze_item");
    await call(other.id, "chat_answer");
    expect(await checkAiLimit(handle.db, user.id, "chat", now)).toEqual({ ok: true });

    await call(user.id, "chat_answer");
    const blocked = await checkAiLimit(handle.db, user.id, "chat", new Date());
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.retryAfterMinutes).toBeGreaterThanOrEqual(59);
    expect(await checkAiLimit(handle.db, user.id, "search")).toEqual({ ok: true });
    const hourLater = new Date(Date.now() + 3_600_000 + 1_000);
    expect(await checkAiLimit(handle.db, user.id, "chat", hourLater)).toEqual({ ok: true });
  });

  it("words the limit for people", () => {
    expect(limitMessage("chat", 5)).toBe("Слишком много вопросов за час. Попробуйте через 5 мин.");
  });
});
