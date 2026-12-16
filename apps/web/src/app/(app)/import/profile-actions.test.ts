import { getProfile, upsertTelegramUser } from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { createLogger } from "@recall/observability";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state: { handle?: TestDb; userId?: string } = {};

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/session", () => ({ requireUser: async () => ({ id: state.userId }) }));
vi.mock("@/server/runtime", () => ({
  getDb: () => ({ db: state.handle?.db }),
  getLogger: () => createLogger({ service: "web-test", level: "silent" }),
}));

const { saveProfile } = await import("./profile-actions");

beforeAll(async () => {
  state.handle = await createTestDb();
  state.userId = (await upsertTelegramUser(state.handle.db, { telegramId: 911 })).id;
}, 30_000);

afterAll(async () => {
  await state.handle?.close();
});

function form(profile: string): FormData {
  const data = new FormData();
  data.set("profile", profile);
  return data;
}

describe("saveProfile", () => {
  it("saves the edited profile and clears it when emptied", async () => {
    const db = state.handle?.db;
    const userId = state.userId;
    if (!db || !userId) throw new Error("no test db");
    await saveProfile(form("  Кто: основатель Recall.  "));
    expect(await getProfile(db, userId)).toBe("Кто: основатель Recall.");
    await saveProfile(form(""));
    expect(await getProfile(db, userId)).toBeNull();
  });

  it("refuses an absurdly long text", async () => {
    await expect(saveProfile(form("я".repeat(10_000)))).rejects.toThrow();
  });
});
