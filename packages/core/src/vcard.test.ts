import { describe, expect, it } from "vitest";
import { toSyncContacts } from "./contacts";
import { relationInfo } from "./family";
import { createSecretBox } from "./secret-box";
import { cleanLabel, parseVCard } from "./vcard";

const aziz = [
  "BEGIN:VCARD",
  "VERSION:3.0",
  "N:Каримов;Азиз;;;",
  "FN:Азиз Каримов",
  "ORG:Банк;Отдел",
  "BDAY;VALUE=date:1604-03-15",
  "NOTE:Любит футбол\\, шахматы",
  "item1.X-ABRELATEDNAMES:Бобур",
  "item1.X-ABLabel:_$!<Brother>!$_",
  "item2.X-ABRELATEDNAMES:Малика",
  "item2.X-ABLabel:жена",
  "UID:aziz-1",
  "END:VCARD",
].join("\r\n");

const family = [
  "BEGIN:VCARD",
  "VERSION:3.0",
  "FN:Семья",
  "N:Семья;;;;",
  "X-ADDRESSBOOKSERVER-KIND:group",
  "X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:aziz-1",
  "UID:group-1",
  "END:VCARD",
].join("\r\n");

describe("vCard", () => {
  it("reads name, org, birthday, note and related names", () => {
    expect(parseVCard(aziz)).toEqual({
      uid: "aziz-1",
      kind: "person",
      name: "Азиз Каримов",
      org: "Банк",
      note: "Любит футбол, шахматы",
      birthday: "--03-15",
      related: [
        { name: "Бобур", label: "Brother" },
        { name: "Малика", label: "жена" },
      ],
      members: [],
    });
  });

  it("unfolds long lines, reads full birthdays and builds the name from N", () => {
    const card = parseVCard(
      "BEGIN:VCARD\nN:Ли;Анна;;;\nBDAY:19900102\nNOTE:длин\n ная\nUID:x\nEND:VCARD",
    );
    expect(card).toMatchObject({ name: "Анна Ли", birthday: "1990-01-02", note: "длинная" });
    expect(parseVCard("BEGIN:VCARD\nFN:Без uid\nEND:VCARD")).toBeNull();
  });

  it("turns groups into tags of their members", () => {
    const cards = [parseVCard(aziz), parseVCard(family)].flatMap((c) => (c ? [c] : []));
    expect(toSyncContacts(cards)).toMatchObject([{ externalId: "aziz-1", groups: ["Семья"] }]);
  });

  it("cleans Apple labels", () => {
    expect(cleanLabel("_$!<Mother>!$_")).toBe("Mother");
    expect(cleanLabel("тётя")).toBe("тётя");
  });
});

describe("relationInfo", () => {
  it("places family by generation and groups the rest", () => {
    expect(relationInfo("Mother")).toEqual({ label: "мама", group: "family", generation: -1 });
    expect(relationInfo("племянник")).toMatchObject({ group: "family", generation: 1 });
    expect(relationInfo("Двоюродный брат")).toMatchObject({ group: "family", generation: 0 });
    expect(relationInfo("бабушка")).toMatchObject({ generation: -2 });
    expect(relationInfo("внучка")).toMatchObject({ generation: 2 });
    expect(relationInfo("коллега")).toMatchObject({ group: "work", generation: null });
    expect(relationInfo("лучший друг")).toMatchObject({ group: "friends" });
    expect(relationInfo("сосед")).toMatchObject({ group: "other", label: "сосед" });
  });
});

describe("secret box", () => {
  it("round-trips and refuses another key", () => {
    const box = createSecretBox("a-long-server-secret");
    const sealed = box.seal("abcd-efgh-ijkl-mnop");
    expect(sealed).not.toContain("abcd");
    expect(box.open(sealed)).toBe("abcd-efgh-ijkl-mnop");
    expect(() => createSecretBox("another-long-secret").open(sealed)).toThrow();
  });
});
