import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMBEDDING_DIMENSIONS } from "../schema";
import { createTestDb, type TestDb } from "../testing/test-db";
import { createItem } from "./items";
import { createPerson } from "./people";
import { completeItem } from "./processing";
import { decideThought, saveItemThoughts } from "./thoughts";
import {
  findSimilarTopics,
  findTopicByTitle,
  getPersonTopic,
  getTopic,
  listItemsWithoutTopics,
  listThoughtsForTopics,
  listTopicBacklinks,
  listTopicSources,
  listTopics,
  listTopicsForExport,
  listTopicsOfThought,
  markItemTopics,
  maxTopicRef,
  TopicConflictError,
  topicLintStats,
  writeTopic,
} from "./topics";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

function axis(i: number, tilt = 0): number[] {
  const v = Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0);
  v[i] = 1;
  v[i + 1] = tilt;
  const n = Math.hypot(1, tilt);
  return v.map((x) => x / n);
}

async function itemWithThoughts(userId: string, title: string, thoughtTitles: string[]) {
  const item = await createItem(handle.db, userId, {
    type: "link",
    sourceUrl: `https://x.dev/${title}`,
  });
  await completeItem(handle.db, item, {
    title,
    summary: "s",
    tags: [],
    kind: "note",
    para: "resource",
    cleanText: "t",
  });
  const saved = await saveItemThoughts(
    handle.db,
    userId,
    item.id,
    thoughtTitles.map((t) => ({
      title: t,
      body: `${t}.`,
      quote: null,
      status: "kept",
      embedding: [],
    })),
  );
  return { item, thoughts: saved };
}

describe("topics", () => {
  it("writes a page with citations and links, and refuses a stale rewrite", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 9101 });
    const other = await upsertTelegramUser(handle.db, { telegramId: 9102 });
    const { item, thoughts } = await itemWithThoughts(user.id, "Статья", [
      "Скоринг для ИП",
      "Лимиты",
    ]);
    const [t1, t2] = thoughts;
    if (!t1 || !t2) throw new Error("no thoughts");
    const foreign = await itemWithThoughts(other.id, "Чужое", ["Чужая мысль"]);

    expect(await listItemsWithoutTopics(handle.db, 50)).toContainEqual({
      id: item.id,
      userId: user.id,
    });
    expect((await listThoughtsForTopics(handle.db, user.id, item.id)).map((t) => t.title)).toEqual([
      "Скоринг для ИП",
      "Лимиты",
    ]);

    const glossary = await writeTopic(handle.db, user.id, {
      parentId: null,
      title: "Глоссарий",
      summary: "Термины",
      body: "Термины.",
      embedding: axis(3),
      sources: [],
      linkTitles: [],
    });
    const page = await writeTopic(handle.db, user.id, {
      parentId: null,
      title: "Service-credit",
      summary: "Как устроен продукт",
      body: "Скоринг для ИП [1]. См. [[глоссарий]].",
      embedding: axis(0),
      sources: [
        { thoughtId: t1.id, ref: 1 },
        { thoughtId: foreign.thoughts[0]?.id as string, ref: 2 },
      ],
      linkTitles: ["Глоссарий", "Нет такой"],
    });
    expect(page.revision).toBe(0);
    expect((await listTopicSources(handle.db, user.id, page.id)).map((s) => s.ref)).toEqual([1]);
    expect(await listTopicBacklinks(handle.db, user.id, glossary.id)).toEqual([
      { id: page.id, title: "Service-credit" },
    ]);
    expect(await listTopicsOfThought(handle.db, user.id, t1.id)).toEqual([
      { id: page.id, title: "Service-credit" },
    ]);

    const updated = await writeTopic(handle.db, user.id, {
      id: page.id,
      revision: 0,
      parentId: null,
      title: "Service-credit",
      summary: "Как устроен продукт",
      body: "Скоринг для ИП [1]. Лимиты [2].",
      embedding: axis(0),
      sources: [{ thoughtId: t2.id, ref: 2 }],
      linkTitles: [],
    });
    expect(updated.revision).toBe(1);
    expect(await maxTopicRef(handle.db, page.id)).toBe(2);
    expect(await listTopicBacklinks(handle.db, user.id, glossary.id)).toEqual([]);

    await expect(
      writeTopic(handle.db, user.id, {
        id: page.id,
        revision: 0,
        parentId: null,
        title: "Service-credit",
        summary: "",
        body: "старое",
        embedding: [],
        sources: [],
        linkTitles: [],
      }),
    ).rejects.toBeInstanceOf(TopicConflictError);
    expect((await getTopic(handle.db, user.id, page.id))?.body).toBe(
      "Скоринг для ИП [1]. Лимиты [2].",
    );
    expect(await getTopic(handle.db, other.id, page.id)).toBeUndefined();

    expect((await findTopicByTitle(handle.db, user.id, " service-CREDIT "))?.id).toBe(page.id);
    expect(await findTopicByTitle(handle.db, other.id, "Service-credit")).toBeUndefined();
    expect(
      (await findSimilarTopics(handle.db, user.id, axis(0, 0.1), { minScore: 0.5 })).map(
        (t) => t.title,
      ),
    ).toEqual(["Service-credit"]);
    expect(await findSimilarTopics(handle.db, other.id, axis(0))).toEqual([]);

    const list = await listTopics(handle.db, user.id);
    expect(list.map((t) => [t.title, t.sourceCount])).toEqual([
      ["Service-credit", 2],
      ["Глоссарий", 0],
    ]);

    const exported = await listTopicsForExport(handle.db, user.id);
    expect(exported.pages.map((p) => p.title)).toEqual(["Service-credit", "Глоссарий"]);
    expect(exported.sources.map((s) => [s.ref, s.title, s.sourceTitle]).sort()).toEqual([
      [1, "Скоринг для ИП", "Статья"],
      [2, "Лимиты", "Статья"],
    ]);
    expect((await listTopicsForExport(handle.db, other.id)).pages).toEqual([]);

    await markItemTopics(handle.db, user.id, item.id);
    expect(await listItemsWithoutTopics(handle.db, 50)).not.toContainEqual({
      id: item.id,
      userId: user.id,
    });

    await decideThought(handle.db, user.id, t2.id, "dismissed");
    expect((await listThoughtsForTopics(handle.db, user.id, item.id)).map((t) => t.title)).toEqual([
      "Скоринг для ИП",
    ]);
  });
});

describe("topicLintStats", () => {
  it("finds pages written this week, contradictions, stale and thin pages", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 9103 });
    const { thoughts } = await itemWithThoughts(user.id, "Линт", ["Одна", "Две"]);
    const page = (title: string, body: string, sources: string[], linkTitles: string[] = []) =>
      writeTopic(handle.db, user.id, {
        parentId: null,
        title,
        summary: "",
        body,
        embedding: [],
        sources: sources.map((thoughtId, i) => ({ thoughtId, ref: i + 1 })),
        linkTitles,
      });
    const ids = thoughts.map((t) => t.id);
    const thin = await page("Тонкая", "Одна [1].", ids.slice(0, 1));
    const linked = await page("Со ссылкой", "Одна [1].", ids.slice(0, 1));
    await page("Спорная", "А [1]. ⚠️ Противоречие: Б [2].", ids, ["Со ссылкой"]);

    const now = new Date();
    const later = new Date(now.getTime() + 60_000);
    const fresh = await topicLintStats(
      handle.db,
      user.id,
      { from: new Date(now.getTime() - 86_400_000), to: later },
      { staleBefore: new Date(now.getTime() - 86_400_000) },
    );
    expect(fresh.updated.map((u) => [u.title, u.created]).sort()).toEqual([
      ["Со ссылкой", true],
      ["Спорная", true],
      ["Тонкая", true],
    ]);
    expect(fresh.contradictions.map((c) => c.title)).toEqual(["Спорная"]);
    expect(fresh.stale).toEqual([]);
    // Created inside the window: not thin yet.
    expect(fresh.thin).toEqual([]);

    const nextWeek = await topicLintStats(
      handle.db,
      user.id,
      { from: later, to: new Date(later.getTime() + 86_400_000) },
      { staleBefore: later },
    );
    expect(nextWeek.updated).toEqual([]);
    expect(nextWeek.stale).toHaveLength(3);
    expect(nextWeek.thin.map((t) => t.id)).toEqual([thin.id]);
    expect(nextWeek.thin.map((t) => t.id)).not.toContain(linked.id);
  });

  it("finds the page about a person and lists page kinds", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 7401 });
    const { person } = await createPerson(handle.db, user.id, {
      name: "Азиз Каримов",
      notes: null,
      howMet: null,
      knownDirectly: true,
    });
    expect(await getPersonTopic(handle.db, user.id, person.id)).toBeUndefined();
    const page = await writeTopic(handle.db, user.id, {
      parentId: null,
      title: "Азиз Каримов",
      summary: "знакомый",
      body: "",
      embedding: [],
      sources: [],
      linkTitles: [],
      kind: "person",
      personId: person.id,
    });
    expect((await getPersonTopic(handle.db, user.id, person.id))?.id).toBe(page.id);
    const other = await upsertTelegramUser(handle.db, { telegramId: 7402 });
    expect(await getPersonTopic(handle.db, other.id, person.id)).toBeUndefined();
    expect(await listTopics(handle.db, user.id)).toMatchObject([
      { id: page.id, kind: "person", personId: person.id },
    ]);
  });
});
