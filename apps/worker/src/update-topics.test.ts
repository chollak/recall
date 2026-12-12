import { FakeAiProvider } from "@recall/ai";
import {
  completeItem,
  createItem,
  getItem,
  getTopic,
  listTopicBacklinks,
  listTopicSources,
  listTopics,
  saveItemThoughts,
  upsertTelegramUser,
  writeTopic,
} from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { createLogger } from "@recall/observability";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { updateItemTopics } from "./update-topics";

let handle: TestDb;
let userId: string;
const logger = createLogger({ service: "worker-test", level: "silent" });

beforeAll(async () => {
  handle = await createTestDb();
  userId = (await upsertTelegramUser(handle.db, { telegramId: 77 })).id;
}, 30_000);

afterAll(async () => {
  await handle.close();
});

async function recordWithThoughts(titles: string[]) {
  const item = await createItem(handle.db, userId, { type: "note", rawText: "Текст" });
  await completeItem(handle.db, item, {
    title: "Запись",
    summary: "Суть",
    tags: [],
    kind: "note",
    para: "resource",
    cleanText: "Текст",
  });
  const thoughts = await saveItemThoughts(
    handle.db,
    userId,
    item.id,
    titles.map((title) => ({
      title,
      body: `${title}.`,
      quote: null,
      status: "kept",
      embedding: [],
    })),
  );
  return { item, thoughts };
}

describe("updateItemTopics", () => {
  it("waits for thoughts, then creates a page with citations", async () => {
    const item = await createItem(handle.db, userId, { type: "note", rawText: "Текст" });
    const ai = new FakeAiProvider();
    expect(await updateItemTopics({ db: handle.db, ai, logger }, { itemId: item.id, userId })).toBe(
      0,
    );
    expect((await getItem(handle.db, userId, item.id))?.topicsAt).toBeNull();

    const { item: ready, thoughts } = await recordWithThoughts(["Скоринг ИП смотрит на оборот"]);
    ai.respondWith("route_topics", {
      updates: [
        { page: null, newTitle: "Скоринг", newSummary: "Как", parent: null, thoughts: [1] },
      ],
    }).respondWith("write_topic", {
      summary: "Как оценивают заёмщиков",
      body: "Скоринг ИП смотрит на оборот [1].",
      split: null,
    });
    const deps = { db: handle.db, ai, logger };
    expect(await updateItemTopics(deps, { itemId: ready.id, userId })).toBe(1);
    const [page] = await listTopics(handle.db, userId);
    expect(page).toMatchObject({
      title: "Скоринг",
      summary: "Как оценивают заёмщиков",
      sourceCount: 1,
    });
    expect((await listTopicSources(handle.db, userId, page?.id as string))[0]?.thoughtId).toBe(
      thoughts[0]?.id,
    );
    expect((await getItem(handle.db, userId, ready.id))?.topicsAt).not.toBeNull();
    // Done once: a second run does nothing.
    expect(await updateItemTopics(deps, { itemId: ready.id, userId })).toBe(0);
  });

  it("appends with the next citation number and moves a grown subtopic onto a child page", async () => {
    const page = await writeTopic(handle.db, userId, {
      parentId: null,
      title: "Service-credit",
      summary: "Продукт",
      body: "Старое [1].",
      embedding: [],
      sources: [],
      linkTitles: [],
    });
    const { thoughts: old } = await recordWithThoughts(["Старая мысль"]);
    await writeTopic(handle.db, userId, {
      id: page.id,
      revision: page.revision,
      parentId: null,
      title: page.title,
      summary: page.summary,
      body: page.body,
      embedding: [],
      sources: [{ thoughtId: old[0]?.id as string, ref: 1 }],
      linkTitles: [],
    });
    const { item } = await recordWithThoughts(["Лимит до 500 млн", "Срок до 3 лет"]);
    // The page has no embedding, so it is not a candidate; the model names it as a new title.
    const ai = new FakeAiProvider()
      .respondWith("route_topics", {
        updates: [
          {
            page: null,
            newTitle: "service-credit",
            newSummary: null,
            parent: null,
            thoughts: [1, 2],
          },
        ],
      })
      .respondWith("write_topic", {
        summary: "Продукт",
        body: "Старое [1]. Условия — см. [[Условия]].",
        split: {
          title: "Условия",
          summary: "Лимиты и сроки",
          body: "Лимит [2]. Срок [3]. Старое [1].",
        },
      });
    const written = await updateItemTopics(
      { db: handle.db, ai, logger },
      { itemId: item.id, userId },
    );
    expect(written).toBe(2);

    expect((await listTopicSources(handle.db, userId, page.id)).map((s) => s.ref)).toEqual([
      1, 2, 3,
    ]);
    const child = (await listTopics(handle.db, userId)).find((t) => t.title === "Условия");
    expect(child?.parentId).toBe(page.id);
    const childPage = await getTopic(handle.db, userId, child?.id as string);
    expect(childPage?.body).toBe("Лимит [2]. Срок [3]. Старое [1].");
    expect(
      (await listTopicSources(handle.db, userId, child?.id as string)).map((s) => s.title),
    ).toEqual(["Старая мысль", "Лимит до 500 млн", "Срок до 3 лет"]);
    expect(await listTopicBacklinks(handle.db, userId, child?.id as string)).toEqual([
      { id: page.id, title: "Service-credit" },
    ]);
  });
});
