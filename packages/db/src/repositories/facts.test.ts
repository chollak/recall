import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../testing/test-db";
import { addFacts, listFacts, listTopicRevisions } from "./facts";
import { TopicConflictError, writeTopic } from "./topics";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

const page = (title: string, body: string) => ({
  parentId: null,
  title,
  summary: `${title} кратко`,
  body,
  embedding: [],
  sources: [],
  linkTitles: [],
});

describe("page facts", () => {
  it("adds dated facts and moves a replaced one to the history", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 7201 });
    const topic = await writeTopic(handle.db, user.id, { ...page("Алишер", ""), kind: "person" });
    expect(topic.kind).toBe("person");

    const [job] = await addFacts(handle.db, user.id, topic.id, [
      { statement: "Работает в Payme", observedAt: new Date("2026-03-01T00:00:00Z") },
      { statement: "  ", observedAt: new Date() },
    ]);
    if (!job) throw new Error("no fact");
    const moved = new Date("2026-12-16T03:00:00Z");
    const [newJob] = await addFacts(
      handle.db,
      user.id,
      topic.id,
      [
        {
          statement: "Перешёл в Uzum",
          observedAt: new Date("2026-12-10T00:00:00Z"),
          supersedes: [job.id],
        },
        { statement: "Любит шахматы", observedAt: new Date("2026-12-11T00:00:00Z") },
      ],
      moved,
    );

    const facts = await listFacts(handle.db, user.id, topic.id);
    expect(facts.current.map((f) => f.statement)).toEqual(["Любит шахматы", "Перешёл в Uzum"]);
    expect(facts.history).toHaveLength(1);
    expect(facts.history[0]).toMatchObject({
      statement: "Работает в Payme",
      supersededAt: moved,
      supersededBy: newJob?.id,
    });
  });

  it("refuses another user's page and ignores another page's facts", async () => {
    const owner = await upsertTelegramUser(handle.db, { telegramId: 7202 });
    const stranger = await upsertTelegramUser(handle.db, { telegramId: 7203 });
    const a = await writeTopic(handle.db, owner.id, page("A", ""));
    const b = await writeTopic(handle.db, owner.id, page("B", ""));
    const [onA] = await addFacts(handle.db, owner.id, a.id, [
      { statement: "факт A", observedAt: new Date() },
    ]);
    await expect(
      addFacts(handle.db, stranger.id, a.id, [{ statement: "чужое", observedAt: new Date() }]),
    ).rejects.toThrow();
    await addFacts(handle.db, owner.id, b.id, [
      { statement: "факт B", observedAt: new Date(), supersedes: [onA?.id ?? ""] },
    ]);
    expect((await listFacts(handle.db, owner.id, a.id)).current).toHaveLength(1);
    expect((await listFacts(handle.db, stranger.id, a.id)).current).toHaveLength(0);
  });
});

describe("page revisions", () => {
  it("keeps the text before every rewrite and none on a refused one", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 7204 });
    const v0 = await writeTopic(handle.db, user.id, page("Маркетинг", "первый текст"));
    const v1 = await writeTopic(handle.db, user.id, {
      ...page("Маркетинг", "второй текст"),
      id: v0.id,
      revision: v0.revision,
    });
    await writeTopic(handle.db, user.id, {
      ...page("Маркетинг", "третий текст"),
      id: v0.id,
      revision: v1.revision,
    });
    await expect(
      writeTopic(handle.db, user.id, { ...page("Маркетинг", "x"), id: v0.id, revision: 0 }),
    ).rejects.toBeInstanceOf(TopicConflictError);

    const revisions = await listTopicRevisions(handle.db, user.id, v0.id);
    expect(revisions.map((r) => [r.revision, r.body])).toEqual([
      [1, "второй текст"],
      [0, "первый текст"],
    ]);
    expect(
      await listTopicRevisions(handle.db, "00000000-0000-0000-0000-000000000000", v0.id),
    ).toEqual([]);
  });
});
