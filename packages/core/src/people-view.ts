import { type RelationInfo, relationInfo } from "./family";

/** The shape `loadPeopleGraph` returns; kept structural so core stays free of db row types. */
export interface GraphInput {
  selfPersonId: string | null;
  nodes: {
    id: string;
    name: string;
    relationToMe: string | null;
    tags: string[];
    knownDirectly: boolean;
  }[];
  edges: { from: string; to: string; relation: string | null }[];
}

export type PersonGroup = RelationInfo["group"] | "me";

export const ME_ID = "me";

const TAG_GROUPS: [RegExp, RelationInfo["group"]][] = [
  [/сем|родн|родств|family/i, "family"],
  [/друз|друг|friend/i, "friends"],
  [/работ|коллег|команд|work|office/i, "work"],
];

/** Colour group of a person: from who they are to the user, else from contact groups (tags). */
export function groupOf(
  node: Pick<GraphInput["nodes"][number], "relationToMe" | "tags">,
): RelationInfo["group"] {
  if (node.relationToMe) {
    const { group } = relationInfo(node.relationToMe);
    if (group !== "other") return group;
  }
  for (const tag of node.tags) {
    for (const [re, group] of TAG_GROUPS) if (re.test(tag)) return group;
  }
  return "other";
}

export interface ViewNode {
  id: string;
  name: string;
  group: PersonGroup;
  /** Short caption under the name: who they are to the user. */
  caption: string | null;
}
export interface ViewEdge {
  from: string;
  to: string;
  label: string | null;
}

/**
 * Nodes and edges for the graph screen. The user is always the centre: their own card when chosen,
 * otherwise a virtual «Я». People they know directly or who have a relation to them hang off it.
 */
export function graphView(graph: GraphInput): { nodes: ViewNode[]; edges: ViewEdge[] } {
  const selfId =
    graph.selfPersonId && graph.nodes.some((n) => n.id === graph.selfPersonId)
      ? graph.selfPersonId
      : null;
  const centre = selfId ?? ME_ID;
  const nodes: ViewNode[] = selfId ? [] : [{ id: ME_ID, name: "Я", group: "me", caption: null }];
  for (const n of graph.nodes) {
    nodes.push({
      id: n.id,
      name: n.id === selfId ? `${n.name} (я)` : n.name,
      group: n.id === selfId ? "me" : groupOf(n),
      caption: n.relationToMe ? relationInfo(n.relationToMe).label : null,
    });
  }
  const seen = new Set<string>();
  const edges: ViewEdge[] = [];
  const add = (from: string, to: string, label: string | null) => {
    if (from === to) return;
    const key = from < to ? `${from}|${to}` : `${to}|${from}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ from, to, label });
  };
  for (const e of graph.edges)
    add(e.from, e.to, e.relation ? relationInfo(e.relation).label : null);
  for (const n of graph.nodes) {
    if (n.id === selfId) continue;
    if (n.relationToMe || n.knownDirectly)
      add(centre, n.id, n.relationToMe ? relationInfo(n.relationToMe).label : null);
  }
  return { nodes, edges };
}

export interface TreePerson {
  id: string;
  name: string;
  /** «сын», or «жена · Алишер» when the tie is through someone else. */
  caption: string | null;
  isMe: boolean;
}
export interface TreeRow {
  /** 0 = the user's generation, −1 parents, +1 children. */
  generation: number;
  title: string;
  people: TreePerson[];
}

const ROW_TITLE: Record<string, string> = {
  "-3": "Прадеды",
  "-2": "Бабушки и дедушки",
  "-1": "Родители, дяди и тёти",
  "0": "Моё поколение",
  "1": "Дети и племянники",
  "2": "Внуки",
  "3": "Правнуки",
};

/**
 * Family tree as generation rows. Generations come from who people are to the user, then spread
 * along family ties between people: an edge X→Y labelled «сын» puts Y one row below X.
 */
export function buildFamilyTree(graph: GraphInput): { rows: TreeRow[]; family: TreePerson[] } {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const selfId = graph.selfPersonId && byId.has(graph.selfPersonId) ? graph.selfPersonId : null;
  const gen = new Map<string, number>();
  const caption = new Map<string, string>();
  if (selfId) gen.set(selfId, 0);
  for (const n of graph.nodes) {
    if (n.id === selfId || !n.relationToMe) continue;
    const info = relationInfo(n.relationToMe);
    caption.set(n.id, info.label);
    if (info.generation !== null) gen.set(n.id, info.generation);
  }
  // Spread generations along family edges until nothing changes.
  const familyEdges = graph.edges
    .filter((e) => e.relation && byId.has(e.from) && byId.has(e.to))
    .map((e) => ({ ...e, info: relationInfo(e.relation ?? "") }))
    .filter((e) => e.info.generation !== null);
  for (let changed = true; changed; ) {
    changed = false;
    for (const e of familyEdges) {
      const step = e.info.generation ?? 0;
      const g1 = gen.get(e.from);
      const g2 = gen.get(e.to);
      if (g1 !== undefined && g2 === undefined) {
        gen.set(e.to, g1 + step);
        if (!caption.has(e.to)) caption.set(e.to, `${e.info.label} · ${byId.get(e.from)?.name}`);
        changed = true;
      } else if (g2 !== undefined && g1 === undefined) {
        gen.set(e.from, g2 - step);
        if (!caption.has(e.from)) caption.set(e.from, `${byId.get(e.to)?.name}: ${e.info.label}`);
        changed = true;
      }
    }
  }
  const person = (id: string): TreePerson => ({
    id,
    name: byId.get(id)?.name ?? "",
    caption: caption.get(id) ?? null,
    isMe: id === selfId,
  });
  const rowsByGen = new Map<number, TreePerson[]>();
  for (const [id, g] of gen) {
    const row = rowsByGen.get(g) ?? [];
    row.push(person(id));
    rowsByGen.set(g, row);
  }
  const rows = [...rowsByGen.entries()]
    .sort(([a], [b]) => a - b)
    .map(([generation, list]) => ({
      generation,
      title: ROW_TITLE[String(generation)] ?? (generation < 0 ? "Предки" : "Потомки"),
      people: list.sort(
        (a, b) => Number(b.isMe) - Number(a.isMe) || a.name.localeCompare(b.name, "ru"),
      ),
    }));
  // Family members whose generation is unknown, e.g. tagged «Семья» without a relation.
  const family = graph.nodes
    .filter((n) => !gen.has(n.id) && groupOf(n) === "family")
    .map((n) => person(n.id))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  return { rows, family };
}
