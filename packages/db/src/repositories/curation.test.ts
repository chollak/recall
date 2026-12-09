import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../testing/test-db";
import { normalizeTagNames, setItemTags, updateItemClassification } from "./curation";
import { createItem, getItem } from "./items";
import { listItemTagNames } from "./processing";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("normalizeTagNames", () => {
  it("lower-cases, strips # and repeats", () => {
    expect(normalizeTagNames([" #Бюджет", "бюджет", "", "  ", "##Бот"])).toEqual(["бюджет", "бот"]);
  });
});

describe("updateItemClassification", () => {
  it("changes kind and folder of the owner's record only", async () => {
    const owner = await upsertTelegramUser(handle.db, { telegramId: 7101 });
    const other = await upsertTelegramUser(handle.db, { telegramId: 7102 });
    const item = await createItem(handle.db, owner.id, { type: "note", rawText: "x" });

    expect(await updateItemClassification(handle.db, other.id, item.id, { kind: "task" })).toBe(
      false,
    );
    expect(
      await updateItemClassification(handle.db, owner.id, item.id, {
        kind: "task",
        para: "project",
      }),
    ).toBe(true);
    const saved = await getItem(handle.db, owner.id, item.id);
    expect(saved?.kind).toBe("task");
    expect(saved?.para).toBe("project");
    expect(await updateItemClassification(handle.db, owner.id, item.id, {})).toBe(false);
  });
});

describe("setItemTags", () => {
  it("replaces the tags of the owner's record", async () => {
    const owner = await upsertTelegramUser(handle.db, { telegramId: 7103 });
    const other = await upsertTelegramUser(handle.db, { telegramId: 7104 });
    const item = await createItem(handle.db, owner.id, { type: "note", rawText: "y" });

    expect(await setItemTags(handle.db, owner.id, item.id, ["Деньги", "бот"])).toBe(true);
    expect(await listItemTagNames(handle.db, owner.id, item.id)).toEqual(["бот", "деньги"]);

    expect(await setItemTags(handle.db, owner.id, item.id, ["бот", "идеи"])).toBe(true);
    expect(await listItemTagNames(handle.db, owner.id, item.id)).toEqual(["бот", "идеи"]);

    expect(await setItemTags(handle.db, other.id, item.id, ["чужое"])).toBe(false);
    expect(await setItemTags(handle.db, owner.id, item.id, [])).toBe(true);
    expect(await listItemTagNames(handle.db, owner.id, item.id)).toEqual([]);
  });
});
