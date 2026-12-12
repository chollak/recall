export interface TopicNodeInput {
  id: string;
  parentId: string | null;
  title: string;
}

export type TopicNode<T extends TopicNodeInput> = T & { children: TopicNode<T>[] };

/** Builds the page tree; a page whose parent is gone (or loops back) becomes a root. */
export function buildTopicTree<T extends TopicNodeInput>(list: T[]): TopicNode<T>[] {
  const nodes = new Map<string, TopicNode<T>>(list.map((t) => [t.id, { ...t, children: [] }]));
  // Only edges already attached count when looking for a loop, so a loop is cut at one place.
  const attached = new Map<string, string>();
  const roots: TopicNode<T>[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    if (parent && !reaches(attached, parent.id, node.id)) {
      parent.children.push(node);
      attached.set(node.id, parent.id);
    } else roots.push(node);
  }
  const sort = (xs: TopicNode<T>[]) => {
    xs.sort((a, b) => a.title.localeCompare(b.title, "ru"));
    for (const x of xs) sort(x.children);
  };
  sort(roots);
  return roots;
}

/** True when walking up from `from` through attached parents meets `target`. */
function reaches(attached: Map<string, string>, from: string, target: string): boolean {
  const seen = new Set<string>();
  let cur: string | undefined = from;
  while (cur && !seen.has(cur)) {
    if (cur === target) return true;
    seen.add(cur);
    cur = attached.get(cur);
  }
  return false;
}

/** Parent chain from the root down to (not including) `id`. */
export function breadcrumbs<T extends TopicNodeInput>(list: T[], id: string): T[] {
  const byId = new Map(list.map((t) => [t.id, t]));
  const out: T[] = [];
  const seen = new Set<string>([id]);
  let cur = byId.get(id)?.parentId ?? null;
  while (cur && !seen.has(cur)) {
    const t = byId.get(cur);
    if (!t) break;
    out.unshift(t);
    seen.add(cur);
    cur = t.parentId;
  }
  return out;
}

/** «1 источник», «3 источника», «5 источников». */
export function sourcesLabel(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  const word =
    mod10 === 1 && mod100 !== 11
      ? "источник"
      : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
        ? "источника"
        : "источников";
  return `${n} ${word}`;
}
