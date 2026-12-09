/** A contact or a contact group, as much of a vCard as Recall uses. */
export interface ParsedCard {
  uid: string;
  kind: "person" | "group";
  name: string;
  org: string | null;
  note: string | null;
  /** "YYYY-MM-DD", or "--MM-DD" when the year is unknown. */
  birthday: string | null;
  /** Related names from the card: "Bobur is this person's «brother»". */
  related: { name: string; label: string }[];
  /** For a group: UIDs of its members. */
  members: string[];
}

/** Unfolds continuation lines (RFC 6350 §3.2) and splits into content lines. */
function contentLines(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\n[ \t]/g, "")
    .split("\n")
    .filter(Boolean);
}

function unescapeValue(value: string): string {
  return value
    .replace(/\\n/gi, "\n")
    .replace(/\\([,;\\])/g, "$1")
    .trim();
}

/** Apple stores built-in labels as `_$!<Brother>!$_`; custom ones as plain text. */
export function cleanLabel(raw: string): string {
  const match = raw.match(/^_\$!<(.+)>!\$_$/);
  return (match ? match[1] : raw)?.trim() ?? "";
}

function parseBirthday(value: string): string | null {
  const v = value.trim();
  const full = v.match(/^(\d{4})-?(\d{2})-?(\d{2})/);
  if (full) {
    // Apple writes 1604 for "no year".
    return full[1] === "1604" ? `--${full[2]}-${full[3]}` : `${full[1]}-${full[2]}-${full[3]}`;
  }
  const noYear = v.match(/^--(\d{2})-?(\d{2})/);
  return noYear ? `--${noYear[1]}-${noYear[2]}` : null;
}

/** Parses one vCard (3.0 or 4.0, Apple flavour). Returns null without a UID or a name. */
export function parseVCard(text: string): ParsedCard | null {
  const props: { group: string | null; name: string; params: string; value: string }[] = [];
  for (const line of contentLines(text)) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const head = line.slice(0, colon);
    const [nameWithGroup = "", ...params] = head.split(";");
    const dot = nameWithGroup.indexOf(".");
    props.push({
      group: dot >= 0 ? nameWithGroup.slice(0, dot) : null,
      name: (dot >= 0 ? nameWithGroup.slice(dot + 1) : nameWithGroup).toUpperCase(),
      params: params.join(";"),
      value: line.slice(colon + 1),
    });
  }
  const get = (n: string) => props.find((p) => p.name === n)?.value;
  const uid = get("UID")?.trim();
  const isGroup =
    get("X-ADDRESSBOOKSERVER-KIND")?.toLowerCase() === "group" ||
    get("KIND")?.toLowerCase() === "group";
  const n = get("N")?.split(";").map(unescape);
  const fromN = n ? [n[1], n[2], n[0]].filter(Boolean).join(" ") : "";
  const org = get("ORG") ? unescapeValue(get("ORG")?.split(";")[0] ?? "") || null : null;
  const name = unescapeValue(get("FN") ?? "") || fromN || org || "";
  if (!uid || !name) return null;

  const related: ParsedCard["related"] = [];
  for (const p of props) {
    if (p.name === "X-ABRELATEDNAMES") {
      const label = p.group
        ? props.find((q) => q.group === p.group && q.name === "X-ABLABEL")?.value
        : undefined;
      related.push({ name: unescapeValue(p.value), label: cleanLabel(label ?? "") });
    } else if (p.name === "RELATED" && /VALUE=TEXT/i.test(p.params)) {
      const type = p.params.match(/TYPE=([^;]+)/i)?.[1] ?? "";
      related.push({ name: unescapeValue(p.value), label: type.toLowerCase() });
    }
  }
  const members = props
    .filter((p) => p.name === "X-ADDRESSBOOKSERVER-MEMBER" || p.name === "MEMBER")
    .map((p) => p.value.replace(/^urn:uuid:/i, "").trim());

  return {
    uid,
    kind: isGroup ? "group" : "person",
    name,
    org: isGroup ? null : org,
    note: get("NOTE") ? unescapeValue(get("NOTE") ?? "") || null : null,
    birthday: get("BDAY") ? parseBirthday(get("BDAY") ?? "") : null,
    related: related.filter((r) => r.name),
    members,
  };
}
