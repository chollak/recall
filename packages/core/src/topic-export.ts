/**
 * Topic pages as an Obsidian vault folder: one `.md` file per page, named by its title so
 * `[[Title]]` links resolve, citations turned into footnotes that name the source.
 */

export interface ExportTopic {
  id: string;
  parentId: string | null;
  title: string;
  summary: string;
  body: string;
  writtenAt: Date;
}

export interface ExportSource {
  topicId: string;
  ref: number;
  title: string;
  sourceTitle: string | null;
  url: string | null;
}

export interface ExportFile {
  path: string;
  content: string;
}

export const EXPORT_FOLDER = "Recall/Темы";

/** A title made safe as a file name on macOS, Windows and in Obsidian links. */
export function fileNameOf(title: string): string {
  const name = title
    .replace(/[\\/:*?"<>|#^[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  return name.slice(0, 100) || "Без названия";
}

const CITATION = /(?<!\[)\[(\d+(?:\s*,\s*\d+)*)\](?!\]|\()/g;

export function topicsToMarkdown(topics: ExportTopic[], sources: ExportSource[]): ExportFile[] {
  const byId = new Map(topics.map((t) => [t.id, t]));
  const used = new Set<string>();
  const nameOf = new Map<string, string>();
  for (const t of [...topics].sort((a, b) => a.title.localeCompare(b.title, "ru"))) {
    let name = fileNameOf(t.title);
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${fileNameOf(t.title)} ${n}`;
    used.add(name.toLowerCase());
    nameOf.set(t.id, name);
  }
  // `[[Title]]` in a body points at the page's title; send it to the file name instead.
  const nameByTitle = new Map(topics.map((t) => [t.title.toLowerCase(), nameOf.get(t.id) ?? ""]));

  return topics.map((t) => {
    const own = sources.filter((s) => s.topicId === t.id).sort((a, b) => a.ref - b.ref);
    const known = new Set(own.map((s) => s.ref));
    const parent = t.parentId ? byId.get(t.parentId) : undefined;
    const children = topics.filter((c) => c.parentId === t.id);
    const body = t.body
      .replace(/\[\[([^\]|]+)(\|[^\]]*)?\]\]/g, (whole, title: string, label?: string) => {
        const name = nameByTitle.get(title.trim().toLowerCase());
        if (!name) return label ? label.slice(1) : title;
        return name === title.trim() ? whole : `[[${name}|${label ? label.slice(1) : title}]]`;
      })
      .replace(CITATION, (whole, list: string) => {
        const refs = list.split(",").map((n) => Number(n.trim()));
        return refs.every((r) => known.has(r)) ? refs.map((r) => `[^${r}]`).join("") : whole;
      });
    const lines = [
      "---",
      `summary: ${JSON.stringify(t.summary)}`,
      `updated: ${t.writtenAt.toISOString().slice(0, 10)}`,
      "source: recall",
      "---",
      "",
    ];
    if (parent) lines.push(`Часть темы [[${nameOf.get(parent.id)}]]`, "");
    lines.push(body.trim());
    if (children.length) {
      lines.push("", "## Подтемы", "");
      for (const c of children) lines.push(`- [[${nameOf.get(c.id)}]]`);
    }
    if (own.length) {
      lines.push("");
      for (const s of own) {
        const from = s.url
          ? `[${s.sourceTitle ?? s.url}](${s.url})`
          : (s.sourceTitle ?? "своя заметка");
        lines.push(`[^${s.ref}]: ${s.title} — ${from}`);
      }
    }
    return { path: `${EXPORT_FOLDER}/${nameOf.get(t.id)}.md`, content: `${lines.join("\n")}\n` };
  });
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A plain (stored, uncompressed) zip archive with UTF-8 names; Markdown is small enough. */
export function zipFiles(files: ExportFile[], at = new Date()): Uint8Array {
  const encoder = new TextEncoder();
  const time = (at.getHours() << 11) | (at.getMinutes() << 5) | Math.floor(at.getSeconds() / 2);
  const date = ((at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.path);
    const data = encoder.encode(file.content);
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 0, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + end.length);
  let at2 = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at2);
    at2 += part.length;
  }
  return out;
}
