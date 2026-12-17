import {
  and,
  asc,
  cosineDistance,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";
import type { Database } from "../client";
import { items, thoughtLinks, thoughts } from "../schema";

export type Thought = typeof thoughts.$inferSelect;
export type ThoughtStatus = Thought["status"];
export type ThoughtRelation = (typeof thoughtLinks.$inferSelect)["relation"];

export interface NewThought {
  title: string;
  body: string;
  quote: string | null;
  status: ThoughtStatus;
  embedding: number[];
}

/** A thought with the record it came from, for lists and pages. */
export interface ThoughtView {
  id: string;
  itemId: string;
  title: string;
  body: string;
  quote: string | null;
  status: ThoughtStatus;
  userTake: string | null;
  createdAt: Date;
  lastShownAt: Date | null;
  source: { title: string | null; url: string | null };
}

const viewColumns = {
  id: thoughts.id,
  itemId: thoughts.itemId,
  title: thoughts.title,
  body: thoughts.body,
  quote: thoughts.quote,
  status: thoughts.status,
  userTake: thoughts.userTake,
  createdAt: thoughts.createdAt,
  lastShownAt: thoughts.lastShownAt,
  sourceTitle: items.title,
  sourceUrl: items.sourceUrl,
};

interface ViewRow {
  id: string;
  itemId: string;
  title: string;
  body: string;
  quote: string | null;
  status: ThoughtStatus;
  userTake: string | null;
  createdAt: Date;
  lastShownAt: Date | null;
  sourceTitle: string | null;
  sourceUrl: string | null;
}

function toView({ sourceTitle, sourceUrl, ...rest }: ViewRow): ThoughtView {
  return { ...rest, source: { title: sourceTitle, url: sourceUrl } };
}

/** Stores the thoughts of one record and marks the record as done, in one transaction. */
export async function saveItemThoughts(
  db: Database,
  userId: string,
  itemId: string,
  rows: NewThought[],
): Promise<Thought[]> {
  return db.transaction(async (tx) => {
    const saved =
      rows.length === 0
        ? []
        : await tx
            .insert(thoughts)
            .values(
              rows.map((r) => ({
                ...r,
                // A thought without a vector is still a thought; it just won't be found by meaning.
                embedding: r.embedding.length > 0 ? r.embedding : null,
                userId,
                itemId,
                decidedAt: r.status === "proposed" ? null : new Date(),
              })),
            )
            .returning();
    await tx
      .update(items)
      .set({ thoughtsAt: new Date() })
      .where(and(eq(items.id, itemId), eq(items.userId, userId)));
    return saved;
  });
}

/** Ready records whose thoughts were never extracted, oldest first. */
export async function listItemsWithoutThoughts(
  db: Database,
  limit = 10,
): Promise<{ id: string; userId: string }[]> {
  return db
    .select({ id: items.id, userId: items.userId })
    .from(items)
    .where(and(eq(items.status, "ready"), isNull(items.thoughtsAt)))
    .orderBy(asc(items.createdAt))
    .limit(limit);
}

/** The user's kept and proposed thoughts closest to `embedding`, cosine similarity ≥ minScore. */
export async function findSimilarThoughts(
  db: Database,
  userId: string,
  embedding: number[],
  options: { limit?: number; minScore?: number; excludeItemId?: string } = {},
): Promise<{ id: string; title: string; body: string; userTake: string | null; score: number }[]> {
  const { limit = 8, minScore = 0.4, excludeItemId } = options;
  const score = sql<number>`1 - (${cosineDistance(thoughts.embedding, embedding)})`;
  const rows = await db
    .select({
      id: thoughts.id,
      title: thoughts.title,
      body: thoughts.body,
      userTake: thoughts.userTake,
      score,
    })
    .from(thoughts)
    .where(
      and(
        eq(thoughts.userId, userId),
        ne(thoughts.status, "dismissed"),
        excludeItemId ? ne(thoughts.itemId, excludeItemId) : undefined,
        sql`${score} >= ${minScore}`,
      ),
    )
    .orderBy(desc(score))
    .limit(limit);
  return rows.map((r) => ({ ...r, score: Number(r.score) }));
}

/** Links in both directions; a later link between the same pair replaces the earlier one. */
export async function saveThoughtLinks(
  db: Database,
  links: { fromId: string; toId: string; relation: ThoughtRelation; score: number }[],
): Promise<void> {
  const rows = links
    .filter((l) => l.fromId !== l.toId)
    .flatMap((l) => [
      { fromThoughtId: l.fromId, toThoughtId: l.toId, relation: l.relation, score: l.score },
      { fromThoughtId: l.toId, toThoughtId: l.fromId, relation: l.relation, score: l.score },
    ]);
  if (rows.length === 0) return;
  await db
    .insert(thoughtLinks)
    .values(rows)
    .onConflictDoUpdate({
      target: [thoughtLinks.fromThoughtId, thoughtLinks.toThoughtId],
      set: { relation: sql`excluded.relation`, score: sql`excluded.score` },
    });
}

export async function getThought(
  db: Database,
  userId: string,
  id: string,
): Promise<ThoughtView | undefined> {
  const [row] = await db
    .select(viewColumns)
    .from(thoughts)
    .innerJoin(items, eq(items.id, thoughts.itemId))
    .where(and(eq(thoughts.id, id), eq(thoughts.userId, userId)));
  return row ? toView(row) : undefined;
}

/** The user's thoughts, newest first; `query` matches title, body and take. */
export async function listThoughts(
  db: Database,
  userId: string,
  options: {
    status?: ThoughtStatus | undefined;
    limit?: number | undefined;
    query?: string | undefined;
    itemId?: string | undefined;
  } = {},
): Promise<ThoughtView[]> {
  const { status, limit = 50, query, itemId } = options;
  const like = query?.trim() ? `%${query.trim().replace(/[%_\\]/g, "\\$&")}%` : undefined;
  const rows = await db
    .select(viewColumns)
    .from(thoughts)
    .innerJoin(items, eq(items.id, thoughts.itemId))
    .where(
      and(
        eq(thoughts.userId, userId),
        status ? eq(thoughts.status, status) : undefined,
        itemId ? eq(thoughts.itemId, itemId) : undefined,
        like
          ? or(
              sql`${thoughts.title} ilike ${like}`,
              sql`${thoughts.body} ilike ${like}`,
              sql`${thoughts.userTake} ilike ${like}`,
            )
          : undefined,
      ),
    )
    .orderBy(desc(thoughts.createdAt), desc(thoughts.id))
    .limit(limit);
  return rows.map(toView);
}

export async function countThoughts(
  db: Database,
  userId: string,
): Promise<Record<ThoughtStatus, number>> {
  const rows = await db
    .select({ status: thoughts.status, n: count() })
    .from(thoughts)
    .where(eq(thoughts.userId, userId))
    .groupBy(thoughts.status);
  const result: Record<ThoughtStatus, number> = { proposed: 0, kept: 0, dismissed: 0 };
  for (const r of rows) result[r.status] = r.n;
  return result;
}

/** Thoughts linked to one thought, strongest first. Dismissed ones are left out. */
export async function listLinkedThoughts(
  db: Database,
  userId: string,
  id: string,
  limit = 6,
): Promise<{ id: string; title: string; relation: ThoughtRelation; createdAt: Date }[]> {
  return db
    .select({
      id: thoughts.id,
      title: thoughts.title,
      relation: thoughtLinks.relation,
      createdAt: thoughts.createdAt,
    })
    .from(thoughtLinks)
    .innerJoin(thoughts, eq(thoughts.id, thoughtLinks.toThoughtId))
    .where(
      and(
        eq(thoughtLinks.fromThoughtId, id),
        eq(thoughts.userId, userId),
        ne(thoughts.status, "dismissed"),
      ),
    )
    .orderBy(desc(thoughtLinks.score))
    .limit(limit);
}

/** Keep or dismiss. Returns the updated thought, or undefined when it is not the user's. */
export async function decideThought(
  db: Database,
  userId: string,
  id: string,
  status: Exclude<ThoughtStatus, "proposed">,
): Promise<Thought | undefined> {
  const [row] = await db
    .update(thoughts)
    .set({ status, decidedAt: new Date() })
    .where(and(eq(thoughts.id, id), eq(thoughts.userId, userId)))
    .returning();
  return row;
}

/** Saves the person's own opinion; a thought with an opinion is kept. */
export async function setThoughtTake(
  db: Database,
  userId: string,
  id: string,
  take: string,
): Promise<Thought | undefined> {
  const text = take.trim();
  const [row] = await db
    .update(thoughts)
    .set({
      userTake: text || null,
      takeItemId: null,
      status: "kept",
      decidedAt: sql`coalesce(${thoughts.decidedAt}, now())`,
    })
    .where(and(eq(thoughts.id, id), eq(thoughts.userId, userId)))
    .returning();
  return row;
}

/** Corrects the wording of a thought. */
export async function editThought(
  db: Database,
  userId: string,
  id: string,
  input: { title: string; body: string },
): Promise<boolean> {
  const rows = await db
    .update(thoughts)
    .set({ title: input.title.trim(), body: input.body.trim() })
    .where(and(eq(thoughts.id, id), eq(thoughts.userId, userId)))
    .returning({ id: thoughts.id });
  return rows.length > 0;
}

export async function setThoughtMessageId(
  db: Database,
  userId: string,
  id: string,
  telegramMessageId: number,
): Promise<void> {
  await db
    .update(thoughts)
    .set({ telegramMessageId })
    .where(and(eq(thoughts.id, id), eq(thoughts.userId, userId)));
}

export async function findThoughtByTelegramMessage(
  db: Database,
  userId: string,
  telegramMessageId: number,
): Promise<Thought | undefined> {
  const [row] = await db
    .select()
    .from(thoughts)
    .where(and(eq(thoughts.userId, userId), eq(thoughts.telegramMessageId, telegramMessageId)));
  return row;
}

/** Marks a voice record as the pending take of a thought; the worker fills the take in. */
export async function setThoughtTakeItem(
  db: Database,
  userId: string,
  id: string,
  itemId: string,
): Promise<void> {
  await db
    .update(thoughts)
    .set({
      takeItemId: itemId,
      status: "kept",
      decidedAt: sql`coalesce(${thoughts.decidedAt}, now())`,
    })
    .where(and(eq(thoughts.id, id), eq(thoughts.userId, userId)));
}

export async function findThoughtByTakeItem(
  db: Database,
  userId: string,
  itemId: string,
): Promise<Thought | undefined> {
  const [row] = await db
    .select()
    .from(thoughts)
    .where(and(eq(thoughts.userId, userId), eq(thoughts.takeItemId, itemId)));
  return row;
}

/**
 * Kept thoughts older than two days that are due again, on the same forgetting curve as the
 * morning brief (go/internal/store.PickThoughtsToResurface): back 3 days after the first
 * showing, then 6, 12, 24… up to 90 days, twice as long when the person wrote their own take.
 * Thoughts linked to something saved this week come first, then the most overdue.
 */
export async function pickThoughtsToResurface(
  db: Database,
  userId: string,
  options: { now?: Date; limit?: number } = {},
): Promise<ThoughtView[]> {
  const now = options.now ?? new Date();
  const limit = options.limit ?? 3;
  // Raw `sql` params skip the column mapping, and postgres-js refuses a Date there.
  const at = now.toISOString();
  const overdue = sql<number>`(
    extract(epoch from ${at}::timestamptz - coalesce(${thoughts.lastShownAt}, ${thoughts.createdAt})) / 86400
    / (least(3 * power(2, greatest(${thoughts.showCount} - 1, 0)), 90)
       * (case when ${thoughts.userTake} is null then 1 else 2 end))
  )`;
  const fresh = sql<number>`(
    select count(*) from ${thoughtLinks}
    join ${thoughts} as fresh on fresh.id = ${thoughtLinks.toThoughtId}
    where ${thoughtLinks.fromThoughtId} = ${thoughts.id}
      and fresh.created_at >= ${at}::timestamptz - interval '7 days'
  )`;
  const rows = await db
    .select(viewColumns)
    .from(thoughts)
    .innerJoin(items, eq(items.id, thoughts.itemId))
    .where(
      and(
        eq(thoughts.userId, userId),
        eq(thoughts.status, "kept"),
        lt(thoughts.createdAt, new Date(now.getTime() - 2 * 86_400_000)),
        or(isNull(thoughts.lastShownAt), sql`${overdue} >= 1`),
      ),
    )
    .orderBy(desc(fresh), desc(overdue), asc(thoughts.createdAt))
    .limit(limit);
  return rows.map(toView);
}

export async function markThoughtsShown(
  db: Database,
  userId: string,
  ids: string[],
  at = new Date(),
): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(thoughts)
    .set({ lastShownAt: at, showCount: sql`${thoughts.showCount} + 1` })
    .where(and(eq(thoughts.userId, userId), inArray(thoughts.id, ids)));
}

/** Kept thoughts created since `since`, for the weekly review. */
export async function countRecentThoughts(
  db: Database,
  userId: string,
  since: Date,
): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(thoughts)
    .where(
      and(eq(thoughts.userId, userId), eq(thoughts.status, "kept"), gte(thoughts.createdAt, since)),
    );
  return row?.n ?? 0;
}
