import { FakeAiProvider } from "@recall/ai";
import {
  completeItem,
  createItem,
  getProfile,
  schema,
  setProfile,
  upsertTelegramUser,
} from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { createLogger } from "@recall/observability";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { refreshProfiles } from "./profile";

let handle: TestDb;
const logger = createLogger({ service: "worker-test", level: "silent" });
const now = new Date("2026-12-16T12:00:00Z");

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

async function note(userId: string, text: string) {
  const item = await createItem(handle.db, userId, { type: "note", rawText: text });
  await completeItem(handle.db, item, { title: text, summary: "s", tags: [], cleanText: text });
}

async function profileAt(userId: string): Promise<Date | null> {
  const [row] = await handle.db
    .select({ at: schema.users.profileAt })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  return row?.at ?? null;
}

describe("refreshProfiles", () => {
  it("writes a profile from own notes, then waits a week", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 601 });
    for (const t of ["Запускаю Recall", "Сын Азиз пошёл в школу", "Хочу выучить Go"])
      await note(user.id, t);
    const ai = new FakeAiProvider().respondWith("compose_profile", {
      changed: true,
      profile: "Кто: основатель Recall.\nБлизкие люди: сын Азиз.",
    });

    expect(await refreshProfiles({ db: handle.db, ai, logger }, now)).toBe(1);
    expect(await getProfile(handle.db, user.id)).toContain("сын Азиз");
    expect(String(ai.calls[0]?.input)).toContain("Хочу выучить Go");

    for (const t of ["ещё", "и ещё", "и снова"]) await note(user.id, t);
    expect(await refreshProfiles({ db: handle.db, ai, logger }, now)).toBe(0);
    expect(ai.calls.filter((c) => c.purpose === "compose_profile")).toHaveLength(1);
  });

  it("keeps a hand-written profile when nothing durable changed, but moves the stamp", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 602 });
    await setProfile(handle.db, user.id, "Написал сам", new Date("2026-11-01T00:00:00Z"));
    for (const t of ["купить хлеб", "позвонить маме", "в спортзал"]) await note(user.id, t);
    const ai = new FakeAiProvider().respondWith("compose_profile", {
      changed: false,
      profile: "Написал сам",
    });

    expect(await refreshProfiles({ db: handle.db, ai, logger }, now)).toBe(0);
    expect(await getProfile(handle.db, user.id)).toBe("Написал сам");
    expect(await profileAt(user.id)).toEqual(now);
  });
});
