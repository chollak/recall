import { createDAVClient } from "tsdav";
import { type ParsedCard, parseVCard } from "./vcard";

export const ICLOUD_CARDDAV_URL = "https://contacts.icloud.com";

export class ContactsAuthError extends Error {
  override name = "ContactsAuthError";
}

export interface ContactCredentials {
  username: string;
  password: string;
}

/** Downloads every card of the account's address books and parses them. */
export type FetchContacts = (credentials: ContactCredentials) => Promise<ParsedCard[]>;

/** iCloud contacts over CardDAV. A wrong Apple ID or app password throws ContactsAuthError. */
export const fetchICloudContacts: FetchContacts = async ({ username, password }) => {
  let client: Awaited<ReturnType<typeof createDAVClient>>;
  try {
    client = await createDAVClient({
      serverUrl: ICLOUD_CARDDAV_URL,
      credentials: { username, password },
      authMethod: "Basic",
      defaultAccountType: "carddav",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/401|unauthori[sz]ed|invalid credentials/i.test(message))
      throw new ContactsAuthError("iCloud rejected the Apple ID or app password");
    throw error;
  }
  const books = await client.fetchAddressBooks();
  const cards: ParsedCard[] = [];
  for (const addressBook of books) {
    for (const vcard of await client.fetchVCards({ addressBook })) {
      const parsed = typeof vcard.data === "string" ? parseVCard(vcard.data) : null;
      if (parsed) cards.push(parsed);
    }
  }
  return cards;
};

export interface SyncContact {
  externalId: string;
  name: string;
  org: string | null;
  note: string | null;
  birthday: string | null;
  /** Names of the contact groups the card is in, e.g. «Семья». */
  groups: string[];
  related: { name: string; label: string }[];
}

/** Turns cards into contacts with their group names; groups themselves are not people. */
export function toSyncContacts(cards: ParsedCard[]): SyncContact[] {
  const groupsOf = new Map<string, string[]>();
  for (const g of cards.filter((c) => c.kind === "group")) {
    for (const uid of g.members) groupsOf.set(uid, [...(groupsOf.get(uid) ?? []), g.name]);
  }
  return cards
    .filter((c) => c.kind === "person")
    .map((c) => ({
      externalId: c.uid,
      name: c.name,
      org: c.org,
      note: c.note,
      birthday: c.birthday,
      groups: [...new Set(groupsOf.get(c.uid) ?? [])],
      related: c.related,
    }));
}
