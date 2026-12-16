import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { items } from "../schema";
import { createTestDb, type TestDb } from "../testing/test-db";
import { createItem } from "./items";
import { completeItem } from "./processing";
import {
  getProfile,
  listOwnNotesSince,
  listUsersDueProfile,
  PROFILE_MAX_CHARS,
  setProfile,
} from "./profile";
import { upsertTelegramUser } from "./users";

let handle: TestDb;

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

async function ownNote(
  userId: string,
  text: string,
  createdAt: Date,
  type: "note" | "link" = "note",
) {
  const item = await createItem(handle.db, userId, { type, rawText: text });
  await completeItem(handle.db, item, {
    title: text,
    summary: "s",
    tags: [],
    cleanText: `${text} (чисто)`,
  });
  await handle.db.update(items).set({ createdAt }).where(eq(items.id, item.id));
}

describe("owner profile", () => {
  it("saves, trims, caps and clears the profile", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 9101 });
    expect(await getProfile(handle.db, user.id)).toBeNull();
    await setProfile(handle.db, user.id, `  ${"я".repeat(PROFILE_MAX_CHARS + 50)}  `);
    expect(await getProfile(handle.db, user.id)).toHaveLength(PROFILE_MAX_CHARS);
    await setProfile(handle.db, user.id, "   ");
    expect(await getProfile(handle.db, user.id)).toBeNull();
  });

  it("is due once enough own notes arrived after a stale profile, and not for other users' notes", async () => {
    const weekAgo = new Date("2026-12-09T12:00:00Z");
    const fresh = await upsertTelegramUser(handle.db, { telegramId: 9102 });
    const stale = await upsertTelegramUser(handle.db, { telegramId: 9103 });
    const quiet = await upsertTelegramUser(handle.db, { telegramId: 9104 });
    await setProfile(handle.db, fresh.id, "свежий", new Date("2026-12-15T00:00:00Z"));
    await setProfile(handle.db, stale.id, "старый", new Date("2026-12-01T00:00:00Z"));
    for (const u of [fresh, stale])
      for (const day of [10, 11])
        await ownNote(u.id, `заметка ${day}`, new Date(`2026-12-${day}T08:00:00Z`));
    await ownNote(stale.id, "ссылка", new Date("2026-12-12T08:00:00Z"), "link");
    await ownNote(quiet.id, "одна", new Date("2026-12-12T08:00:00Z"));

    const due = await listUsersDueProfile(handle.db, {
      olderThan: weekAgo,
      minNotes: 2,
      limit: 10,
    });
    const ids = due.map((d) => d.userId);
    expect(ids).toContain(stale.id);
    expect(ids).not.toContain(fresh.id);
    expect(ids).not.toContain(quiet.id);
    expect(due.find((d) => d.userId === stale.id)?.profile).toBe("старый");
  });

  it("lists only the user's own notes after a date, newest first, with the tidied text", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 9105 });
    const other = await upsertTelegramUser(handle.db, { telegramId: 9106 });
    await ownNote(user.id, "до", new Date("2026-12-01T08:00:00Z"));
    await ownNote(user.id, "после 1", new Date("2026-12-10T08:00:00Z"));
    await ownNote(user.id, "после 2", new Date("2026-12-11T08:00:00Z"));
    await ownNote(user.id, "ссылка", new Date("2026-12-11T09:00:00Z"), "link");
    await ownNote(other.id, "чужая", new Date("2026-12-11T08:00:00Z"));

    const notes = await listOwnNotesSince(handle.db, user.id, new Date("2026-12-05T00:00:00Z"), 10);
    expect(notes.map((n) => n.text)).toEqual(["после 2 (чисто)", "после 1 (чисто)"]);
    expect(await listOwnNotesSince(handle.db, user.id, null, 10)).toHaveLength(3);
  });
});
