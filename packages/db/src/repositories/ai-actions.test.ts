import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aiActions } from "../schema";
import { createTestDb, type TestDb } from "../testing/test-db";
import { actionHref, listAiActions } from "./ai-actions";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("ai actions", () => {
  it("lists the user's own actions, newest first, with links", async () => {
    const me = await upsertTelegramUser(handle.db, { telegramId: 7301 });
    const other = await upsertTelegramUser(handle.db, { telegramId: 7302 });
    const topicId = "11111111-1111-4111-8111-111111111111";
    await handle.db.insert(aiActions).values([
      {
        userId: me.id,
        kind: "update_topic",
        summary: "Переписал «Кофе»",
        undo: { topic_id: topicId, before: 1, after: 2 },
        createdAt: new Date("2026-12-15T03:00:00Z"),
      },
      {
        userId: me.id,
        kind: "merge_people",
        summary: "Склеил «Азиз» с «Азиз Каримов»",
        undo: { keep: { id: "p1" }, dup: { id: "p2" } },
        createdAt: new Date("2026-12-16T03:00:00Z"),
        undoneAt: new Date("2026-12-16T08:00:00Z"),
      },
      { userId: other.id, kind: "update_topic", summary: "чужое", undo: {} },
    ]);

    const all = await listAiActions(handle.db, me.id);
    expect(all.map((a) => a.summary)).toEqual([
      "Склеил «Азиз» с «Азиз Каримов»",
      "Переписал «Кофе»",
    ]);
    expect(all[0]?.href).toBe("/people/p1");
    expect(all[0]?.undoneAt).not.toBeNull();
    expect(all[1]?.href).toBe(`/topics/${topicId}`);

    const recent = await listAiActions(handle.db, me.id, {
      since: new Date("2026-12-16T00:00:00Z"),
    });
    expect(recent).toHaveLength(1);
  });

  it("has no link for an unknown kind or a broken payload", () => {
    expect(actionHref("something", { topic_id: "x" })).toBeNull();
    expect(actionHref("update_topic", null)).toBeNull();
    expect(actionHref("merge_people", { keep: "x" })).toBeNull();
  });
});
