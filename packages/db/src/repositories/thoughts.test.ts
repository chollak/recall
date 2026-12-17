import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMBEDDING_DIMENSIONS } from "../schema";
import { createTestDb, type TestDb } from "../testing/test-db";
import {
  claimBrief,
  completeBrief,
  listBriefRecipients,
  releaseBrief,
  setBriefSettings,
} from "./briefs";
import { createItem } from "./items";
import { completeItem } from "./processing";
import {
  countThoughts,
  decideThought,
  editThought,
  findSimilarThoughts,
  findThoughtByTakeItem,
  findThoughtByTelegramMessage,
  getThought,
  listItemsWithoutThoughts,
  listLinkedThoughts,
  listThoughts,
  markThoughtsShown,
  pickThoughtsToResurface,
  saveItemThoughts,
  saveThoughtLinks,
  setThoughtMessageId,
  setThoughtTake,
  setThoughtTakeItem,
} from "./thoughts";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

/** A unit vector pointing mostly along axis `i`. */
function axis(i: number, tilt = 0): number[] {
  const v = Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0);
  v[i] = 1;
  v[i + 1] = tilt;
  const n = Math.hypot(1, tilt);
  return v.map((x) => x / n);
}

async function readyItem(userId: string, title: string) {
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
  return item;
}

const thought = (title: string, embedding: number[], status: "proposed" | "kept" = "proposed") => ({
  title,
  body: `${title}: подробнее`,
  quote: null,
  status,
  embedding,
});

describe("thoughts", () => {
  it("saves a record's thoughts once and finds the similar ones", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 9001 });
    const other = await upsertTelegramUser(handle.db, { telegramId: 9002 });
    const item = await readyItem(user.id, "Статья");
    expect(await listItemsWithoutThoughts(handle.db)).toContainEqual({
      id: item.id,
      userId: user.id,
    });

    const [a, b] = await saveItemThoughts(handle.db, user.id, item.id, [
      thought("Сжимать важнее, чем хранить", axis(0)),
      thought("Возвращаться к записям по делу", axis(5), "kept"),
    ]);
    expect(a?.status).toBe("proposed");
    expect(b?.decidedAt).not.toBeNull();
    expect(await listItemsWithoutThoughts(handle.db)).not.toContainEqual({
      id: item.id,
      userId: user.id,
    });

    const similar = await findSimilarThoughts(handle.db, user.id, axis(0, 0.2), { minScore: 0.5 });
    expect(similar.map((s) => s.title)).toEqual(["Сжимать важнее, чем хранить"]);
    expect(await findSimilarThoughts(handle.db, other.id, axis(0))).toEqual([]);
    expect(
      await findSimilarThoughts(handle.db, user.id, axis(0), { excludeItemId: item.id }),
    ).toEqual([]);

    expect(await getThought(handle.db, user.id, a?.id as string)).toMatchObject({
      title: "Сжимать важнее, чем хранить",
      source: { title: "Статья", url: "https://x.dev/Статья" },
    });
    expect(await getThought(handle.db, other.id, a?.id as string)).toBeUndefined();
  });

  it("keeps, dismisses, edits and takes opinions", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 9003 });
    const item = await readyItem(user.id, "Пост");
    const [a, b] = await saveItemThoughts(handle.db, user.id, item.id, [
      thought("Первая", axis(10)),
      thought("Вторая", axis(20)),
    ]);
    const aId = a?.id as string;
    const bId = b?.id as string;

    expect((await decideThought(handle.db, user.id, bId, "dismissed"))?.status).toBe("dismissed");
    await setThoughtMessageId(handle.db, user.id, aId, 777);
    expect((await findThoughtByTelegramMessage(handle.db, user.id, 777))?.id).toBe(aId);

    const voice = await createItem(handle.db, user.id, { type: "voice" });
    await setThoughtTakeItem(handle.db, user.id, aId, voice.id);
    expect((await findThoughtByTakeItem(handle.db, user.id, voice.id))?.status).toBe("kept");

    const taken = await setThoughtTake(handle.db, user.id, aId, "  согласен  ");
    expect(taken).toMatchObject({ userTake: "согласен", takeItemId: null, status: "kept" });
    expect(await editThought(handle.db, user.id, aId, { title: "Новая", body: "Текст" })).toBe(
      true,
    );

    expect(await countThoughts(handle.db, user.id)).toEqual({ proposed: 0, kept: 1, dismissed: 1 });
    expect(
      (await listThoughts(handle.db, user.id, { status: "kept" })).map((t) => t.title),
    ).toEqual(["Новая"]);
    expect((await listThoughts(handle.db, user.id, { query: "соглас" })).length).toBe(1);
    expect((await listThoughts(handle.db, user.id, { query: "100%" })).length).toBe(0);
  });

  it("links thoughts both ways and resurfaces the ones tied to fresh saves", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 9004 });
    const now = new Date();
    const old = new Date(now.getTime() - 30 * 86_400_000);
    const oldItem = await readyItem(user.id, "Старое");
    const [lonely, linked, dismissed] = await saveItemThoughts(handle.db, user.id, oldItem.id, [
      thought("Одинокая", axis(30), "kept"),
      thought("Связанная", axis(40), "kept"),
      thought("Выброшенная", axis(50), "kept"),
    ]);
    await decideThought(handle.db, user.id, dismissed?.id as string, "dismissed");
    // Back-date the old thoughts.
    const { thoughts } = await import("../schema");
    await handle.db.update(thoughts).set({ createdAt: old });

    const newItem = await readyItem(user.id, "Новое");
    const [fresh] = await saveItemThoughts(handle.db, user.id, newItem.id, [
      thought("Свежая", axis(41), "kept"),
    ]);
    await saveThoughtLinks(handle.db, [
      { fromId: fresh?.id as string, toId: linked?.id as string, relation: "develops", score: 0.8 },
    ]);
    expect(await listLinkedThoughts(handle.db, user.id, linked?.id as string)).toMatchObject([
      { title: "Свежая", relation: "develops" },
    ]);

    const picked = await pickThoughtsToResurface(handle.db, user.id, { now, limit: 5 });
    expect(picked.map((t) => t.title)).toEqual(["Связанная", "Одинокая"]);

    await markThoughtsShown(handle.db, user.id, [linked?.id as string], now);
    const next = await pickThoughtsToResurface(handle.db, user.id, { now, limit: 5 });
    expect(next.map((t) => t.id)).toEqual([lonely?.id]);
  });

  it("brings a thought back on a forgetting curve, later when the person wrote a take", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 9006 });
    const now = new Date();
    const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
    const item = await readyItem(user.id, "Кривая");
    const [once, twice, withTake] = await saveItemThoughts(handle.db, user.id, item.id, [
      thought("Один показ", axis(60), "kept"),
      thought("Два показа", axis(70), "kept"),
      thought("С мнением", axis(80), "kept"),
    ]);
    const { thoughts } = await import("../schema");
    const { eq } = await import("drizzle-orm");
    await handle.db
      .update(thoughts)
      .set({ createdAt: daysAgo(60) })
      .where(eq(thoughts.userId, user.id));
    // Shown 4 days ago: due after 3 days on the first round, after 6 on the second,
    // and after 6 on the first round when the person wrote their own take.
    const shown = { lastShownAt: daysAgo(4) };
    await handle.db
      .update(thoughts)
      .set({ ...shown, showCount: 1 })
      .where(eq(thoughts.id, once?.id as string));
    await handle.db
      .update(thoughts)
      .set({ ...shown, showCount: 2 })
      .where(eq(thoughts.id, twice?.id as string));
    await handle.db
      .update(thoughts)
      .set({ ...shown, showCount: 1, userTake: "согласен" })
      .where(eq(thoughts.id, withTake?.id as string));

    const picked = await pickThoughtsToResurface(handle.db, user.id, { now, limit: 5 });
    expect(picked.map((t) => t.title)).toEqual(["Один показ"]);
  });

  it("claims one brief per day and respects the off switch", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 9005 });
    expect(await listBriefRecipients(handle.db)).toContainEqual(
      expect.objectContaining({ userId: user.id, briefHour: 9 }),
    );
    const first = await claimBrief(handle.db, user.id, "2026-12-10");
    expect(first).not.toBeNull();
    expect(await claimBrief(handle.db, user.id, "2026-12-10")).toBeNull();
    await releaseBrief(handle.db, user.id, first as string);
    const second = await claimBrief(handle.db, user.id, "2026-12-10");
    await completeBrief(handle.db, user.id, second as string, { text: "x", sentAt: new Date() });

    await setBriefSettings(handle.db, user.id, { enabled: false, hour: 30 });
    expect((await listBriefRecipients(handle.db)).map((r) => r.userId)).not.toContain(user.id);
  });
});
