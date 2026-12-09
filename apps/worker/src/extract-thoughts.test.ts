import { FakeAiProvider } from "@recall/ai";
import {
  completeItem,
  createItem,
  getItem,
  listLinkedThoughts,
  listThoughts,
  saveItemThoughts,
  setThoughtTakeItem,
  upsertTelegramUser,
} from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { createLogger } from "@recall/observability";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type ExtractDeps, extractItemThoughts, thoughtMessage } from "./extract-thoughts";

let handle: TestDb;
let userId: string;
const logger = createLogger({ service: "worker-test", level: "silent" });

beforeAll(async () => {
  handle = await createTestDb();
  userId = (await upsertTelegramUser(handle.db, { telegramId: 42 })).id;
}, 30_000);

afterAll(async () => {
  await handle.close();
});

async function readyItem(type: "link" | "note" | "voice", kind: "note" | "task" = "note") {
  const item = await createItem(handle.db, userId, { type, rawText: "Текст записи" });
  await completeItem(handle.db, item, {
    title: "Запись",
    summary: "Суть",
    tags: [],
    kind,
    para: "resource",
    cleanText: "Чистый текст",
  });
  return item;
}

function deps(answer: unknown, overrides: Partial<ExtractDeps> = {}) {
  const sent: { chat: number; text: string; buttons: unknown }[] = [];
  let nextId = 100;
  const sendMessage = vi.fn(async (chat: number, text: string, buttons?: unknown) => {
    sent.push({ chat, text, buttons });
    return nextId++;
  });
  const ai = new FakeAiProvider().respondWith("extract_thoughts", answer);
  return { deps: { db: handle.db, ai, logger, sendMessage, ...overrides }, sent, ai };
}

const one = (title: string, links: { ref: number; relation: string }[] = []) => ({
  title,
  body: "Почему это важно.",
  quote: null,
  links,
});

describe("extractItemThoughts", () => {
  it("proposes a link's thoughts in Telegram with buttons, once", async () => {
    const item = await readyItem("link");
    const { deps: d, sent } = deps({ thoughts: [one("Первая"), one("Вторая")] });
    expect(await extractItemThoughts(d, { itemId: item.id, userId })).toBe(2);
    const saved = await listThoughts(handle.db, userId, { itemId: item.id });
    expect(saved.map((s) => s.status)).toEqual(["proposed", "proposed"]);
    expect(sent).toHaveLength(2);
    expect(sent[0]?.text).toMatch(/^💡 (Первая|Вторая)/);
    expect(JSON.stringify(sent[0]?.buttons)).toContain("th:keep:");
    expect((await getItem(handle.db, userId, item.id))?.thoughtsAt).not.toBeNull();
    // A second run does nothing.
    expect(await extractItemThoughts(d, { itemId: item.id, userId })).toBe(0);
  });

  it("keeps the person's own note and links it to an older thought", async () => {
    const older = await readyItem("link");
    const [old] = await saveItemThoughts(handle.db, userId, older.id, [
      { title: "Старая", body: "b", quote: null, status: "kept", embedding: [] },
    ]);
    // Make the old thought the nearest neighbour of anything: same vector as the fake gives.
    const { fakeEmbedding } = await import("@recall/ai");
    const { schema } = await import("@recall/db");
    const { eq } = await import("drizzle-orm");
    await handle.db
      .update(schema.thoughts)
      .set({ embedding: fakeEmbedding("Запись\nСуть") })
      .where(eq(schema.thoughts.id, old?.id as string));

    const note = await readyItem("note");
    const { deps: d, sent } = deps({
      thoughts: [one("Моя мысль", [{ ref: 1, relation: "develops" }])],
    });
    expect(await extractItemThoughts(d, { itemId: note.id, userId })).toBe(1);
    const [mine] = await listThoughts(handle.db, userId, { itemId: note.id });
    expect(mine?.status).toBe("kept");
    expect(await listLinkedThoughts(handle.db, userId, old?.id as string)).toMatchObject([
      { title: "Моя мысль", relation: "develops" },
    ]);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain("↔ развивает вашей мыслью «Старая»");
    expect(sent[0]?.buttons).toBeUndefined();
  });

  it("skips tasks and stays quiet about old records", async () => {
    const task = await readyItem("note", "task");
    const { deps: d, ai } = deps({ thoughts: [one("X")] });
    expect(await extractItemThoughts(d, { itemId: task.id, userId })).toBe(0);
    expect(ai.calls).toHaveLength(0);

    const old = await readyItem("link");
    const later = () => new Date(Date.now() + 2 * 3_600_000);
    const quiet = deps({ thoughts: [one("Тихая")] }, { now: later });
    expect(await extractItemThoughts(quiet.deps, { itemId: old.id, userId })).toBe(1);
    expect(quiet.sent).toHaveLength(0);
  });

  it("turns a voice answer into the thought's take", async () => {
    const source = await readyItem("link");
    const [t] = await saveItemThoughts(handle.db, userId, source.id, [
      { title: "Спорная", body: "b", quote: null, status: "proposed", embedding: [] },
    ]);
    const voice = await readyItem("voice");
    await setThoughtTakeItem(handle.db, userId, t?.id as string, voice.id);
    const { deps: d, sent, ai } = deps({ thoughts: [] });
    expect(await extractItemThoughts(d, { itemId: voice.id, userId })).toBe(0);
    const [after] = await listThoughts(handle.db, userId, { itemId: source.id });
    expect(after).toMatchObject({ userTake: "Чистый текст", status: "kept" });
    expect(sent[0]?.text).toContain("Записал ваше мнение");
    expect(ai.calls).toHaveLength(0);
  });

  it("formats at most two links", () => {
    const text = thoughtMessage({ title: "T", body: "B" }, [
      { relation: "contradicts", title: "A" },
      { relation: "example", title: "B" },
      { relation: "similar", title: "C" },
    ]);
    expect(text).toBe("💡 T\n\nB\n\n↔ спорит с вашей мыслью «A»\n\n↔ пример к вашей мыслью «B»");
  });
});
