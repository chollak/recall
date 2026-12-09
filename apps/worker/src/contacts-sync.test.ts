import { ContactsAuthError } from "@recall/core/contacts";
import { createSecretBox } from "@recall/core/secret-box";
import { parseVCard } from "@recall/core/vcard";
import { getContactAccount, listPeople, saveContactAccount, upsertTelegramUser } from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { createLogger } from "@recall/observability";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SYNC_ERRORS, syncDueContacts } from "./contacts-sync";

let handle: TestDb;
const logger = createLogger({ service: "worker-test", level: "silent" });
const box = createSecretBox("test-server-secret-123");

beforeAll(async () => {
  handle = await createTestDb();
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("syncDueContacts", () => {
  it("downloads cards with the decrypted password and records the outcome", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 8101 });
    await saveContactAccount(handle.db, user.id, {
      username: "me@icloud.com",
      secret: box.seal("app-pass"),
    });
    const card = parseVCard("BEGIN:VCARD\nFN:Азиз\nUID:a1\nEND:VCARD");
    const fetchContacts = vi.fn(async () => (card ? [card] : []));

    expect(await syncDueContacts({ db: handle.db, logger, fetchContacts, box })).toBe(1);
    expect(fetchContacts).toHaveBeenCalledWith({ username: "me@icloud.com", password: "app-pass" });
    expect((await listPeople(handle.db, user.id)).map((p) => p.name)).toEqual(["Азиз"]);
    expect(await getContactAccount(handle.db, user.id)).toMatchObject({
      lastError: null,
      contactCount: 1,
    });
    // Not due again today.
    expect(await syncDueContacts({ db: handle.db, logger, fetchContacts, box })).toBe(0);
  });

  it("explains a rejected password and a broken secret", async () => {
    const user = await upsertTelegramUser(handle.db, { telegramId: 8102 });
    await saveContactAccount(handle.db, user.id, {
      username: "x@icloud.com",
      secret: box.seal("bad"),
    });
    const rejecting = vi.fn(async () => {
      throw new ContactsAuthError("no");
    });
    await syncDueContacts({ db: handle.db, logger, fetchContacts: rejecting, box });
    expect((await getContactAccount(handle.db, user.id))?.lastError).toBe(SYNC_ERRORS.auth);

    await saveContactAccount(handle.db, user.id, { username: "x@icloud.com", secret: "garbage" });
    await syncDueContacts({ db: handle.db, logger, fetchContacts: rejecting, box });
    expect((await getContactAccount(handle.db, user.id))?.lastError).toBe(SYNC_ERRORS.key);
  });
});
