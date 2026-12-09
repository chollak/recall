import { FakeAiProvider } from "@recall/ai";
import { createItem, saveItemThoughts, schema, upsertTelegramUser } from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { createLogger } from "@recall/observability";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sendMorningBriefs } from "./brief";

let handle: TestDb;
const logger = createLogger({ service: "worker-test", level: "silent" });
const morning = new Date("2026-12-10T04:30:00Z"); // 09:30 in Tashkent

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("sendMorningBriefs", () => {
  it("sends old thoughts once a day and stays silent with nothing to say", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 77 });
    const quiet = await upsertTelegramUser(handle.db, { telegramId: 78 });
    const item = await createItem(handle.db, user.id, { type: "link", sourceUrl: "https://x.y" });
    await saveItemThoughts(handle.db, user.id, item.id, [
      { title: "Старая мысль", body: "b", quote: null, status: "kept", embedding: [] },
    ]);
    await handle.db
      .update(schema.thoughts)
      .set({ createdAt: new Date("2026-11-01T00:00:00Z") })
      .where(eq(schema.thoughts.userId, user.id));

    const sendMessage = vi.fn(async (_chat: number, _text: string) => 1);
    const ai = new FakeAiProvider().respondWith("brief_question", { question: "Где применить?" });
    const deps = { db: handle.db, ai, sendMessage, logger };

    expect(await sendMorningBriefs(deps, morning)).toBe(1);
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(sendMessage.mock.calls[0]?.[0]).toBe(77);
    expect(String(sendMessage.mock.calls[0]?.[1])).toContain("Старая мысль");
    expect(await sendMorningBriefs(deps, morning)).toBe(0);
    expect(sendMessage).toHaveBeenCalledOnce();
    void quiet;
  });

  it("retries the day after a failed send", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 79 });
    const item = await createItem(handle.db, user.id, { type: "link", sourceUrl: "https://z.y" });
    await saveItemThoughts(handle.db, user.id, item.id, [
      { title: "Новая", body: "b", quote: null, status: "proposed", embedding: [] },
    ]);
    const failing = vi.fn(async () => {
      throw new Error("blocked");
    });
    const ai = new FakeAiProvider();
    const day = new Date("2026-12-11T04:30:00Z");
    expect(await sendMorningBriefs({ db: handle.db, ai, sendMessage: failing, logger }, day)).toBe(
      0,
    );
    const ok = vi.fn(async (_chat: number, _text: string) => 1);
    expect(await sendMorningBriefs({ db: handle.db, ai, sendMessage: ok, logger }, day)).toBe(1);
    expect(ok.mock.calls.map((c) => c[0])).toContain(79);
  });
});
