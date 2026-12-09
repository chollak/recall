import { FakeAiProvider } from "@recall/ai";
import { completeItem, createItem, replaceChunks, upsertTelegramUser } from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerQuestion, NOTHING_FOUND, stripMarkdown } from "./chat";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

async function seedItem(userId: string, ai: FakeAiProvider, title: string, text: string) {
  const item = await createItem(handle.db, userId, {
    type: "link",
    sourceUrl: `https://example.com/${encodeURIComponent(title)}`,
  });
  await completeItem(handle.db, item, {
    title,
    summary: `${title} кратко`,
    cleanText: text,
    tags: [],
  });
  const [embedding] = await ai.embed([text], { purpose: "t" });
  await replaceChunks(handle.db, item.id, [{ text, embedding: embedding ?? [] }]);
  return item;
}

describe("answerQuestion", () => {
  it("answers from the base with only the sources it cites", async () => {
    const ai = new FakeAiProvider();
    const user = await upsertTelegramUser(handle.db, { telegramId: 1 });
    await seedItem(user.id, ai, "PARA", "метод PARA делит заметки на проекты сферы ресурсы архив");
    await seedItem(user.id, ai, "Плов", "рецепт плова с бараниной PARA");
    ai.respondWith("chat_answer", {
      answer: "PARA делит заметки на четыре папки [1].",
      used_sources: [1],
    });

    const result = await answerQuestion({ db: handle.db, ai }, user.id, "PARA");
    expect(result.answer).toContain("[1]");
    expect(result.citations).toHaveLength(1);
    expect(result.citations[0]).toMatchObject({ n: 1 });
    expect(result.citations[0]?.url).toMatch(/^https:\/\/example\.com\//);

    const call = ai.calls.find((c) => c.purpose === "chat_answer");
    expect(call?.input).toContain('<source n="1">');
    expect(call?.input).toContain("Вопрос: PARA");
  });

  it("says so without calling the model when nothing matches", async () => {
    const ai = new FakeAiProvider();
    const user = await upsertTelegramUser(handle.db, { telegramId: 2 });
    const result = await answerQuestion({ db: handle.db, ai }, user.id, "что угодно");
    expect(result).toEqual({ answer: NOTHING_FOUND, citations: [] });
    expect(ai.calls.some((c) => c.purpose === "chat_answer")).toBe(false);
  });
});

describe("stripMarkdown", () => {
  it("removes emphasis and headings, turns bullets into dashes, keeps citations", () => {
    expect(
      stripMarkdown(
        "## Итог\n**Нурсултан** знает PHP [1].\n- первый *важный* пункт [2]\n* второй\nкод `x` и 2 * 3 = 6",
      ),
    ).toBe(
      "Итог\nНурсултан знает PHP [1].\n— первый важный пункт [2]\n— второй\nкод x и 2 * 3 = 6",
    );
  });
});
