import { FakeAiProvider } from "@recall/ai";
import {
  completeItem,
  createItem,
  replaceChunks,
  saveItemThoughts,
  schema,
  setProfile,
  upsertTelegramUser,
  writeTopic,
} from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  answerQuestion,
  describePeople,
  describeThoughts,
  NOTHING_FOUND,
  quoteOf,
  stripMarkdown,
} from "./chat";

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
      used_topics: [],
    });

    const result = await answerQuestion({ db: handle.db, ai }, user.id, "PARA");
    expect(result.answer).toContain("[1]");
    expect(result.citations).toHaveLength(1);
    expect(result.citations[0]).toMatchObject({ n: 1 });
    expect(result.citations[0]?.url).toMatch(/^https:\/\/example\.com\//);
    expect(result.citations[0]?.quote).toBeTruthy();

    const call = ai.calls.find((c) => c.purpose === "chat_answer");
    expect(call?.input).toContain('<source n="1">');
    expect(call?.input).toContain("Вопрос: PARA");
  });

  it("puts the owner profile first when there is one", async () => {
    const ai = new FakeAiProvider();
    const user = await upsertTelegramUser(handle.db, { telegramId: 31 });
    await seedItem(user.id, ai, "Сто дней", "игра сто дней в телеграме");
    await setProfile(handle.db, user.id, "Проекты и работа: игра «Сто дней».");
    ai.respondWith("chat_answer", { answer: "Да [1].", used_sources: [1], used_topics: [] });

    await answerQuestion({ db: handle.db, ai }, user.id, "сто дней");
    const input = String(ai.calls.find((c) => c.purpose === "chat_answer")?.input);
    expect(input.startsWith("<profile>\nПроекты и работа: игра «Сто дней».\n</profile>")).toBe(
      true,
    );
  });

  it("says so without calling the model when nothing matches", async () => {
    const ai = new FakeAiProvider();
    const user = await upsertTelegramUser(handle.db, { telegramId: 2 });
    const result = await answerQuestion({ db: handle.db, ai }, user.id, "что угодно");
    expect(result).toEqual({ answer: NOTHING_FOUND, citations: [] });
    expect(ai.calls.some((c) => c.purpose === "chat_answer")).toBe(false);
  });
});

describe("topics in chat", () => {
  it("answers from the closest topic page and names the pages it used", async () => {
    const ai = new FakeAiProvider();
    const user = await upsertTelegramUser(handle.db, { telegramId: 4 });
    const question = "как работает скоринг для ИП?";
    const [vector] = await ai.embed([question], { purpose: "t" });
    const page = await writeTopic(handle.db, user.id, {
      parentId: null,
      title: "Скоринг",
      summary: "Как оценивают заёмщиков",
      body: "Для ИП смотрят оборот за 6 месяцев [1].",
      embedding: vector ?? [],
      sources: [],
      linkTitles: [],
    });
    ai.respondWith("chat_answer", {
      answer: "Для ИП смотрят оборот за полгода.",
      used_sources: [],
      used_topics: ["t1"],
    });
    const result = await answerQuestion({ db: handle.db, ai }, user.id, question);
    expect(result.topics).toEqual([{ id: page.id, title: "Скоринг" }]);
    const input = String(ai.calls.find((c) => c.purpose === "chat_answer")?.input);
    expect(input).toContain('<topic letter="T1" title="Скоринг">');
    expect(input).toContain("оборот за 6 месяцев");
  });
});

describe("people in chat", () => {
  it("gives the model the network with intro chains, even when no record matches", async () => {
    const ai = new FakeAiProvider();
    const user = await upsertTelegramUser(handle.db, { telegramId: 3 });
    const [nursultan, bobur] = await handle.db
      .insert(schema.people)
      .values([
        { userId: user.id, name: "Нурсултан", notes: "Backend на PHP в команде" },
        { userId: user.id, name: "Бобур", notes: "CTO в Payme", knownDirectly: false },
      ])
      .returning();
    if (!nursultan || !bobur) throw new Error("seed failed");
    await handle.db
      .insert(schema.personEdges)
      .values({ fromPersonId: nursultan.id, toPersonId: bobur.id, relation: "однокурсники" });

    const people = await describePeople(handle.db, user.id);
    expect(people).toContain("- Нурсултан: Backend на PHP в команде [знаком лично]");
    expect(people).toContain(
      "Бобур: CTO в Payme [через знакомых: Нурсултан → Бобур (однокурсники)]",
    );

    ai.respondWith("chat_answer", {
      answer: "Познакомить с CTO может Нурсултан, он однокурсник Бобура.",
      used_sources: [],
      used_topics: [],
    });
    const result = await answerQuestion({ db: handle.db, ai }, user.id, "кто познакомит с CTO?");
    expect(result.answer).toContain("Нурсултан");
    expect(result.citations).toEqual([]);
    expect(ai.calls.find((c) => c.purpose === "chat_answer")?.input).toContain("<people>");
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

describe("quoteOf", () => {
  it("keeps short text and cuts long text at a word", () => {
    expect(quoteOf("  короткий   текст ")).toBe("короткий текст");
    const long = "слово ".repeat(100);
    const q = quoteOf(long);
    expect(q.endsWith("слово…")).toBe(true);
    expect(q.length).toBeLessThanOrEqual(281);
  });
});

describe("describeThoughts", () => {
  it("gives the model the person's own thoughts closest to the question", async () => {
    const ai = new FakeAiProvider();
    const user = await upsertTelegramUser(handle.db, { telegramId: 77 });
    const item = await createItem(handle.db, user.id, { type: "note", rawText: "x" });
    const [embedding] = await ai.embed(["онбординг"], { purpose: "t" });
    const [t] = await saveItemThoughts(handle.db, user.id, item.id, [
      {
        title: "Онбординг важнее фич",
        body: "Первая неделя решает",
        quote: null,
        status: "kept",
        embedding: embedding ?? [],
      },
    ]);
    const { setThoughtTake } = await import("@recall/db");
    await setThoughtTake(handle.db, user.id, t?.id as string, "у нас так и было");
    const text = await describeThoughts({ db: handle.db, ai }, user.id, "онбординг");
    expect(text).toContain(
      "- Онбординг важнее фич: Первая неделя решает (мнение пользователя: у нас так и было)",
    );
    expect(await describeThoughts({ db: handle.db, ai }, user.id, "совсем другое")).toBeNull();
  });
});
