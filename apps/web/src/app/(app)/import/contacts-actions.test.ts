import { ContactsAuthError } from "@recall/core/contacts";
import { createSecretBox } from "@recall/core/secret-box";
import { getContactAccount, schema, upsertTelegramUser } from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { createLogger } from "@recall/observability";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const SECRET = "test-secret-for-credentials";
const state: { handle?: TestDb; userId?: string; login: () => Promise<void> } = {
  login: async () => {},
};

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("@/server/session", () => ({ requireUser: async () => ({ id: state.userId }) }));
vi.mock("@/server/runtime", () => ({
  getDb: () => ({ db: state.handle?.db }),
  getLogger: () => createLogger({ service: "web-test", level: "silent" }),
  getCredentialsSecret: () => SECRET,
}));
vi.mock("@recall/core/contacts", async (original) => ({
  ...(await original<typeof import("@recall/core/contacts")>()),
  checkICloudLogin: () => state.login(),
}));

const { chooseSelf, connectContacts, disconnectContacts, syncContactsNow } = await import(
  "./contacts-actions"
);

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

beforeAll(async () => {
  state.handle = await createTestDb();
  state.userId = (await upsertTelegramUser(state.handle.db, { telegramId: 901 })).id;
}, 30_000);

afterAll(async () => {
  await state.handle?.close();
});

describe("contacts actions", () => {
  it("connects only after iCloud accepts the login, and stores the password encrypted", async () => {
    const db = state.handle?.db;
    const userId = state.userId;
    if (!db || !userId) throw new Error("no test db");
    const good = { username: "me@icloud.com", password: "abcd efgh ijkl mnop" };

    await expect(connectContacts(form({ ...good, username: "nope" }))).rejects.toThrow(
      "contacts=invalid",
    );
    state.login = async () => {
      throw new ContactsAuthError();
    };
    await expect(connectContacts(form(good))).rejects.toThrow("contacts=auth");
    expect(await getContactAccount(db, userId)).toBeUndefined();

    state.login = async () => {};
    await expect(connectContacts(form(good))).rejects.toThrow("contacts=ok");
    const account = await getContactAccount(db, userId);
    expect(account?.username).toBe("me@icloud.com");
    expect(account?.secret).not.toContain("abcd");
    expect(createSecretBox(SECRET).open(account?.secret ?? "")).toBe("abcdefghijklmnop");

    await expect(syncContactsNow()).rejects.toThrow("contacts=queued");
    await expect(disconnectContacts()).rejects.toThrow("contacts=off");
    expect(await getContactAccount(db, userId)).toBeUndefined();
  });

  it("sets the user's own card, ignoring ids of other people", async () => {
    const db = state.handle?.db;
    const userId = state.userId;
    if (!db || !userId) throw new Error("no test db");
    const [me] = await db.insert(schema.people).values({ userId, name: "Шукур" }).returning();
    if (!me) throw new Error("seed failed");
    const selfOf = async () =>
      (await db.select().from(schema.users).where(eq(schema.users.id, userId)))[0]?.selfPersonId;

    await expect(chooseSelf(form({ personId: me.id }))).rejects.toThrow("contacts=queued");
    expect(await selfOf()).toBe(me.id);
    await expect(
      chooseSelf(form({ personId: "00000000-0000-4000-8000-000000000000" })),
    ).rejects.toThrow("redirect");
    expect(await selfOf()).toBeNull();
  });
});
