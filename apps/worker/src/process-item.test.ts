import { FakeAiProvider } from "@recall/ai";
import type { RawAnalysis } from "@recall/core/analyze";
import {
  createItem,
  getItem,
  listItemTagNames,
  schema,
  setBotReplyId,
  upsertTelegramUser,
} from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { createLogger } from "@recall/observability";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type ProcessDeps, processItem } from "./process-item";

let handle: TestDb;
let userId: string;

const article = `<html><head><title>Векторный поиск</title></head><body><article>
  <p>${"Эмбеддинги превращают текст в векторы, а близкие по смыслу тексты оказываются рядом. ".repeat(6)}</p>
</article></body></html>`;

/** A full analyze_item answer; tests override only what they check. */
function reply(fields: Partial<RawAnalysis> = {}): RawAnalysis {
  return {
    title: "Векторный поиск",
    summary: "Эмбеддинги кладут похожие тексты рядом.",
    tags: ["Поиск", "ии"],
    kind: "note",
    para: "resource",
    clean_text: null,
    remind_at: null,
    people: [],
    relations: [],
    ...fields,
  };
}

function deps(overrides: Partial<ProcessDeps> = {}): ProcessDeps & { ai: FakeAiProvider } {
  const ai = new FakeAiProvider().respondWith("analyze_item", reply());
  return {
    db: handle.db,
    ai,
    fetchPage: vi.fn(async () => article),
    logger: createLogger({ service: "worker-test", level: "silent" }),
    ...overrides,
  } as ProcessDeps & { ai: FakeAiProvider };
}

beforeAll(async () => {
  handle = await createTestDb();
  userId = (await upsertTelegramUser(handle.db, { telegramId: 1 })).id;
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("processItem", () => {
  it("reads the page, saves summary and tags, and is a no-op the second time", async () => {
    const d = deps();
    const item = await createItem(handle.db, userId, {
      type: "link",
      sourceUrl: "https://x.dev/vectors",
      rawText: "почитать",
    });
    await expect(processItem(d, item.id)).resolves.toBe("ready");
    const saved = await getItem(handle.db, userId, item.id);
    expect(saved).toMatchObject({ status: "ready", title: "Векторный поиск" });
    expect(saved?.cleanText).toContain("почитать");
    expect(saved?.cleanText).toContain("Эмбеддинги превращают текст");
    expect(await listItemTagNames(handle.db, userId, item.id)).toEqual(["ии", "поиск"]);
    expect(d.ai.calls[0]?.input).toContain("Заголовок страницы: Векторный поиск");
    await expect(processItem(d, item.id)).resolves.toBe("skipped");
  });

  it("reads a GitHub file from its raw Markdown copy", async () => {
    const fetchPage = vi.fn(async () => "---\nname: better-ui\n---\n\n# Better UI\n\nUse spacing.");
    const d = deps({ fetchPage });
    const item = await createItem(handle.db, userId, {
      type: "link",
      sourceUrl: "https://github.com/jakubkrehel/skills/blob/main/skills/better-ui/SKILL.md",
    });
    await expect(processItem(d, item.id)).resolves.toBe("ready");
    expect(fetchPage).toHaveBeenCalledWith(
      "https://raw.githubusercontent.com/jakubkrehel/skills/main/skills/better-ui/SKILL.md",
    );
    expect(d.ai.calls[0]?.input).toContain("Заголовок страницы: better-ui");
    expect((await getItem(handle.db, userId, item.id))?.cleanText).toContain(
      "# Better UI\n\nUse spacing.",
    );
  });

  it("turns the bot's saved reply into title, tags and folder", async () => {
    const editMessage = vi.fn(async () => undefined);
    const d = deps({ editMessage });
    const item = await createItem(handle.db, userId, { type: "note", rawText: "про поиск" });
    await setBotReplyId(handle.db, userId, item.id, 777);
    await expect(processItem(d, item.id)).resolves.toBe("ready");
    expect(editMessage).toHaveBeenCalledWith(
      1,
      777,
      "✅ Сохранено: Векторный поиск\n#поиск #ии\nПапка: Ресурсы",
    );
  });

  it("leaves imported records without a bot reply alone", async () => {
    const editMessage = vi.fn(async () => undefined);
    const item = await createItem(handle.db, userId, { type: "note", rawText: "импорт" });
    await expect(processItem(deps({ editMessage }), item.id)).resolves.toBe("ready");
    expect(editMessage).not.toHaveBeenCalled();
  });

  it("keeps the tidied thought, links people and schedules the reminder", async () => {
    const sendMessage = vi.fn(async () => undefined);
    const d = deps({ sendMessage });
    d.ai.respondWith(
      "analyze_item",
      reply({
        kind: "reminder",
        para: "inbox",
        clean_text: "Написать Азизу про знакомство с Дилшод.",
        remind_at: "2099-01-02T09:00",
        people: [
          { name: "Азиз", context: "знакомый", known: true },
          { name: "Дилшод", context: "знакомый Азиза", known: false },
        ],
        relations: [{ a: "Азиз", b: "Дилшод", relation: "друзья" }],
      }),
    );
    const item = await createItem(handle.db, userId, {
      type: "note",
      rawText: "ээ напомни написать азизу про знакомство с дилшод",
    });
    await expect(processItem(d, item.id)).resolves.toBe("ready");
    const saved = await getItem(handle.db, userId, item.id);
    expect(saved).toMatchObject({
      kind: "reminder",
      para: "inbox",
      cleanText: "Написать Азизу про знакомство с Дилшод.",
      rawText: "ээ напомни написать азизу про знакомство с дилшод",
    });
    const [reminder] = await handle.db
      .select()
      .from(schema.reminders)
      .where(eq(schema.reminders.itemId, item.id));
    expect(reminder?.remindAt.toISOString()).toBe("2099-01-02T04:00:00.000Z");
    expect(sendMessage).toHaveBeenCalledWith(
      1,
      expect.stringMatching(/^⏰ Напомню 2 янв.*09:00: /),
    );
    const links = await handle.db
      .select()
      .from(schema.itemPeople)
      .where(eq(schema.itemPeople.itemId, item.id));
    expect(links).toHaveLength(2);
    const edges = await handle.db.select().from(schema.personEdges);
    expect(edges.map((e) => e.relation)).toEqual(["друзья"]);
  });

  it("still tags a link whose page can't be fetched, from the message text", async () => {
    const d = deps({ fetchPage: vi.fn(async () => Promise.reject(new Error("http 403"))) });
    const item = await createItem(handle.db, userId, {
      type: "link",
      sourceUrl: "https://paywall.example/a",
      rawText: "статья про ии",
    });
    await expect(processItem(d, item.id)).resolves.toBe("ready");
    expect((await getItem(handle.db, userId, item.id))?.cleanText).toBe("статья про ии");
  });

  it("transcribes a voice note once, then tags it like a note", async () => {
    const downloadVoice = vi.fn(async () => ({ data: new Uint8Array([1]), filename: "v.oga" }));
    const d = deps({ downloadVoice });
    d.ai.transcribeAs("  купить молоко и позвонить Азизу  ");
    const item = await createItem(handle.db, userId, {
      type: "voice",
      telegramFileId: "file-1",
      mediaDurationSec: 7,
    });
    await expect(processItem(d, item.id)).resolves.toBe("ready");
    expect(downloadVoice).toHaveBeenCalledWith("file-1");
    const saved = await getItem(handle.db, userId, item.id);
    expect(saved).toMatchObject({ status: "ready", rawText: "купить молоко и позвонить Азизу" });
    expect(d.ai.calls.map((c) => c.method)).toEqual(["transcribe", "generateObject", "embed"]);
  });

  it("does not pay for a second transcription when only the analysis failed", async () => {
    const downloadVoice = vi.fn(async () => ({ data: new Uint8Array([1]), filename: "v.oga" }));
    const d = deps({ downloadVoice });
    d.ai.transcribeAs("мысль голосом");
    d.ai.respondWith("analyze_item", { title: "", summary: "", tags: [] });
    const item = await createItem(handle.db, userId, { type: "voice", telegramFileId: "file-2" });
    await expect(processItem(d, item.id)).rejects.toThrow();
    d.ai.respondWith("analyze_item", reply({ title: "Мысль", summary: "Коротко.", tags: [] }));
    await expect(processItem(d, item.id)).resolves.toBe("ready");
    expect(downloadVoice).toHaveBeenCalledTimes(1);
  });

  it("leaves voice notes queued when transcription isn't configured", async () => {
    const item = await createItem(handle.db, userId, { type: "voice" });
    await expect(processItem(deps(), item.id)).resolves.toBe("deferred");
    expect((await getItem(handle.db, userId, item.id))?.status).toBe("new");
  });

  it("marks the item failed with the reason and rethrows for a retry", async () => {
    const d = deps();
    d.ai.respondWith("analyze_item", { title: "", summary: "", tags: [] });
    const item = await createItem(handle.db, userId, { type: "note", rawText: "мысль" });
    await expect(processItem(d, item.id)).rejects.toThrow();
    const failed = await getItem(handle.db, userId, item.id);
    expect(failed?.status).toBe("failed");
    expect(failed?.error).toBeTruthy();
    // A retry may claim a failed item again.
    d.ai.respondWith("analyze_item", reply({ title: "Мысль", summary: "Коротко.", tags: [] }));
    await expect(processItem(d, item.id)).resolves.toBe("ready");
  });
});
