/**
 * A small Markdown reader for topic pages. Pages are written by our own prompt, so only the
 * subset it asks for is supported: headings, paragraphs, lists, quotes, bold, links,
 * `[[Page]]` links and `[3]` citations. The result is a tree rendered as React elements,
 * never as raw HTML.
 */

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "bold"; children: Inline[] }
  | { kind: "page"; title: string; label: string }
  | { kind: "cite"; refs: number[] }
  | { kind: "link"; href: string; label: string };

export type Block =
  | { kind: "heading"; level: 2 | 3; text: Inline[] }
  | { kind: "paragraph"; text: Inline[] }
  | { kind: "quote"; text: Inline[] }
  | { kind: "list"; ordered: boolean; items: Inline[][] };

const LIST_ITEM = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/;

export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (paragraph.length)
      blocks.push({ kind: "paragraph", text: parseInline(paragraph.join(" ")) });
    if (list)
      blocks.push({ kind: "list", ordered: list.ordered, items: list.items.map(parseInline) });
    paragraph = [];
    list = null;
  };
  for (const raw of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const level = (heading[1]?.length ?? 2) <= 2 ? 2 : 3;
      blocks.push({ kind: "heading", level, text: parseInline(heading[2] ?? "") });
      continue;
    }
    if (line.startsWith(">")) {
      flush();
      blocks.push({ kind: "quote", text: parseInline(line.replace(/^>\s?/, "")) });
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (item) {
      const ordered = item[1] !== undefined;
      if (paragraph.length || (list && list.ordered !== ordered)) flush();
      list ??= { ordered, items: [] };
      list.items.push(item[2] ?? "");
      continue;
    }
    if (list && /^\s+/.test(raw)) {
      // A wrapped list item continues the last one.
      list.items[list.items.length - 1] += ` ${line.trim()}`;
      continue;
    }
    if (list) flush();
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}

const INLINE =
  /\*\*(.+?)\*\*|\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\[(\d+(?:\s*,\s*\d+)*)\]|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ kind: "text", text: text.slice(last, at) });
    if (m[1] !== undefined) out.push({ kind: "bold", children: parseInline(m[1]) });
    else if (m[2] !== undefined) {
      const title = m[2].trim();
      out.push({ kind: "page", title, label: m[3]?.trim() || title });
    } else if (m[4] !== undefined)
      out.push({ kind: "cite", refs: m[4].split(",").map((n) => Number(n.trim())) });
    else if (m[5] !== undefined && m[6] !== undefined)
      out.push({ kind: "link", href: m[6], label: m[5] });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}
