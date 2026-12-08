import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../testing/test-db";
import {
  confirmLoginRequest,
  consumeLoginRequest,
  createLoginRequest,
  createSession,
  deleteSession,
  getSessionUser,
  SESSION_TTL_MS,
} from "./auth";
import { upsertTelegramUser } from "./users";

let handle: TestDb;
beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);
afterAll(() => handle.close());

describe("login via Telegram bot", () => {
  it("confirmed request yields a session exactly once", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 100 });
    const req = await createLoginRequest(handle.db);
    expect(await consumeLoginRequest(handle.db, req.id)).toBeUndefined();
    expect(await confirmLoginRequest(handle.db, req.code, user.id)).toBe(true);
    const first = await consumeLoginRequest(handle.db, req.id);
    expect(first?.userId).toBe(user.id);
    expect(await consumeLoginRequest(handle.db, req.id)).toBeUndefined();
    expect(await confirmLoginRequest(handle.db, req.code, user.id)).toBe(false);
  });

  it("expired request cannot be confirmed", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 101 });
    const past = new Date(Date.now() - 60 * 60 * 1000);
    const req = await createLoginRequest(handle.db, past);
    expect(await confirmLoginRequest(handle.db, req.code, user.id)).toBe(false);
  });
});

describe("sessions", () => {
  it("resolves the user until deleted or expired", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 102 });
    const token = await createSession(handle.db, user.id);
    expect((await getSessionUser(handle.db, token))?.id).toBe(user.id);
    const later = new Date(Date.now() + SESSION_TTL_MS + 1000);
    expect(await getSessionUser(handle.db, token, later)).toBeUndefined();
    await deleteSession(handle.db, token);
    expect(await getSessionUser(handle.db, token)).toBeUndefined();
    expect(await getSessionUser(handle.db, "forged")).toBeUndefined();
  });
});
