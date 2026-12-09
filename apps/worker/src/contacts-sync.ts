import { ContactsAuthError, type FetchContacts, toSyncContacts } from "@recall/core/contacts";
import type { createSecretBox } from "@recall/core/secret-box";
import {
  type Database,
  finishContactSync,
  listDueContactAccounts,
  syncContactPeople,
} from "@recall/db";
import { type Logger, withContextFields } from "@recall/observability";

export const SYNC_ERRORS = {
  auth: "iCloud не принял Apple ID или пароль приложения. Создайте новый пароль и подключите заново.",
  failed: "Не удалось связаться с iCloud. Попробуем снова завтра, или нажмите «Синхронизировать».",
  key: "Не удалось расшифровать пароль. Подключите контакты заново.",
} as const;

/** Syncs every address book that is due; one account's failure never stops the others. */
export async function syncDueContacts(
  deps: {
    db: Database;
    logger: Logger;
    fetchContacts: FetchContacts;
    box: ReturnType<typeof createSecretBox>;
  },
  now = new Date(),
): Promise<number> {
  let synced = 0;
  for (const account of await listDueContactAccounts(deps.db, now)) {
    await withContextFields({ userId: account.userId }, async () => {
      let password: string;
      try {
        password = deps.box.open(account.secret);
      } catch (err) {
        deps.logger.warn({ err }, "contact password cannot be decrypted");
        await finishContactSync(deps.db, account.id, { error: SYNC_ERRORS.key });
        return;
      }
      try {
        const cards = await deps.fetchContacts({ username: account.username, password });
        const contacts = toSyncContacts(cards);
        const result = await syncContactPeople(deps.db, account.userId, contacts);
        await finishContactSync(deps.db, account.id, {
          error: null,
          contactCount: contacts.length,
        });
        deps.logger.info({ contacts: contacts.length, ...result }, "contacts synced");
        synced += 1;
      } catch (err) {
        const auth = err instanceof ContactsAuthError;
        deps.logger.warn({ err, auth }, "contact sync failed");
        await finishContactSync(deps.db, account.id, {
          error: auth ? SYNC_ERRORS.auth : SYNC_ERRORS.failed,
        });
      }
    });
  }
  return synced;
}
