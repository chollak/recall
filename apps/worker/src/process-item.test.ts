import { FakeAiProvider } from "@recall/ai";
import { createItem, getItem, listItemTagNames, upsertTelegramUser } from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { createLogger } from "@recall/observability";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type ProcessDeps, processItem } from "./process-item";

let handle: TestDb;
let userId: string;

const article = `<html><head><title>Векторный поиск</title></head><body><article>
  <p>${"Эмбеддинги превращают текст в векторы, а близкие по смыслу тексты оказываются рядом. ".repeat(6)}</p>
</article></body></html>`;

function deps(overrides: Partial<ProcessDeps> = {}): ProcessDeps & { ai: FakeAiProvider } {
  const ai = new FakeAiProvider().respondWith("analyze_item", {
    title: "Векторный поиск",
    summary: "Эмбеддинги кладут похожие тексты рядом.",
    tags: ["Поиск", "ии"],
  });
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
    d.ai.respondWith("analyze_item", { title: "Мысль", summary: "Коротко.", tags: [] });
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
    d.ai.respondWith("analyze_item", { title: "Мысль", summary: "Коротко.", tags: [] });
    await expect(processItem(d, item.id)).resolves.toBe("ready");
  });
});
