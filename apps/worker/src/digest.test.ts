import { FakeAiProvider } from "@recall/ai";
import { completeItem, createItem, listDigests, upsertTelegramUser, writeTopic } from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { createLogger } from "@recall/observability";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sendWeeklyDigests } from "./digest";

let handle: TestDb;
const logger = createLogger({ service: "worker-test", level: "silent" });
const canned = {
  intro: "Неделя про найм.",
  themes: [{ title: "Найм", insight: "Связь между кандидатами.", records: [1] }],
  next_step: null,
};

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

async function saveReady(userId: string, title: string) {
  const item = await createItem(handle.db, userId, { type: "note", rawText: title });
  await completeItem(handle.db, item, { title, summary: "s", cleanText: title, tags: [] });
}

describe("sendWeeklyDigests", () => {
  it("sends one digest per week on Sunday evening and retries after a failure", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 601 });
    for (const title of ["Кандидат Азиз", "Вопросы", "Оффер"]) await saveReady(user.id, title);
    const ai = new FakeAiProvider().respondWith("weekly_digest", canned);
    // Tashkent Sunday 23:59, so the items saved "now" fall inside the week.
    const sunday = new Date(Date.now());
    const day = sunday.getUTCDay();
    sunday.setUTCDate(sunday.getUTCDate() + ((7 - day) % 7));
    sunday.setUTCHours(18, 59, 0, 0);
    if (sunday.getTime() < Date.now()) sunday.setUTCDate(sunday.getUTCDate() + 7);

    const monday = new Date(sunday.getTime() - 24 * 3_600_000);
    const idle = vi.fn(async () => undefined);
    expect(await sendWeeklyDigests({ db: handle.db, ai, sendMessage: idle, logger }, monday)).toBe(
      0,
    );

    const failing = vi.fn(async () => Promise.reject(new Error("blocked")));
    expect(
      await sendWeeklyDigests({ db: handle.db, ai, sendMessage: failing, logger }, sunday),
    ).toBe(0);

    const sendMessage = vi.fn(async () => undefined);
    expect(await sendWeeklyDigests({ db: handle.db, ai, sendMessage, logger }, sunday)).toBe(1);
    expect(sendMessage).toHaveBeenCalledWith(
      601,
      expect.stringContaining("🗓 Итоги недели · записей: 3"),
    );
    expect(await sendWeeklyDigests({ db: handle.db, ai, sendMessage, logger }, sunday)).toBe(0);
    expect(await listDigests(handle.db, user.id)).toMatchObject([{ itemCount: 3 }]);
  });

  it("sends the topic check alone in a quiet week", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 602 });
    await writeTopic(handle.db, user.id, {
      parentId: null,
      title: "Скоринг",
      summary: "",
      body: "А. ⚠️ Противоречие: Б.",
      embedding: [],
      sources: [],
      linkTitles: [],
    });
    const ai = new FakeAiProvider();
    const sunday = new Date(Date.now());
    sunday.setUTCDate(sunday.getUTCDate() + ((7 - sunday.getUTCDay()) % 7));
    sunday.setUTCHours(18, 59, 0, 0);
    if (sunday.getTime() < Date.now()) sunday.setUTCDate(sunday.getUTCDate() + 7);
    const texts: string[] = [];
    const sendMessage = vi.fn(async (chat: number, text: string) => {
      if (chat === 602) texts.push(text);
      return undefined;
    });
    await sendWeeklyDigests({ db: handle.db, ai, sendMessage, logger }, sunday);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toMatch(/^🧹 Проверка тем/);
    expect(texts[0]).toContain("🌱 Новые темы: «Скоринг»");
    expect(texts[0]).toContain("противоречия, стоит решить, кто прав: «Скоринг»");
    expect(ai.calls.some((c) => c.purpose === "weekly_digest")).toBe(false);
  });
});
