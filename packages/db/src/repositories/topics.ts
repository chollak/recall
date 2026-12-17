import {
  and,
  asc,
  cosineDistance,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  sql,
} from "drizzle-orm";
import type { Database } from "../client";
import { items, thoughts, topicLinks, topicRevisions, topicSources, topics } from "../schema";

export type Topic = typeof topics.$inferSelect;

/** Thrown when a page changed between reading and writing it; the job retries. */
export class TopicConflictError extends Error {
  constructor(topicId: string) {
    super(`topic ${topicId} changed while it was being rewritten`);
    this.name = "TopicConflictError";
  }
}

export interface TopicListEntry {
  id: string;
  kind: Topic["kind"];
  personId: string | null;
  parentId: string | null;
  title: string;
  summary: string;
  writtenAt: Date;
  sourceCount: number;
}

/** All of the user's pages, as a flat list; the caller builds the tree from `parentId`. */
export async function listTopics(db: Database, userId: string): Promise<TopicListEntry[]> {
  const rows = await db
    .select({
      id: topics.id,
      kind: topics.kind,
      personId: topics.personId,
      parentId: topics.parentId,
      title: topics.title,
      summary: topics.summary,
      writtenAt: topics.writtenAt,
      sourceCount: count(topicSources.thoughtId),
    })
    .from(topics)
    .leftJoin(topicSources, eq(topicSources.topicId, topics.id))
    .where(eq(topics.userId, userId))
    .groupBy(topics.id)
    .orderBy(asc(topics.title));
  return rows.map((r) => ({ ...r, sourceCount: Number(r.sourceCount) }));
}

export async function getTopic(
  db: Database,
  userId: string,
  id: string,
): Promise<Topic | undefined> {
  const [row] = await db
    .select()
    .from(topics)
    .where(and(eq(topics.id, id), eq(topics.userId, userId)));
  return row;
}

/** The page about a person card, if Recall has written one. */
export async function getPersonTopic(
  db: Database,
  userId: string,
  personId: string,
): Promise<Topic | undefined> {
  const [row] = await db
    .select()
    .from(topics)
    .where(and(eq(topics.userId, userId), eq(topics.personId, personId)));
  return row;
}

/** Case-insensitive lookup by title. */
export async function findTopicByTitle(
  db: Database,
  userId: string,
  title: string,
): Promise<Topic | undefined> {
  const [row] = await db
    .select()
    .from(topics)
    .where(and(eq(topics.userId, userId), sql`lower(${topics.title}) = lower(${title.trim()})`));
  return row;
}

/** The user's pages closest in meaning to `embedding`, cosine similarity ≥ minScore. */
export async function findSimilarTopics(
  db: Database,
  userId: string,
  embedding: number[],
  options: { limit?: number; minScore?: number } = {},
): Promise<
  { id: string; parentId: string | null; title: string; summary: string; score: number }[]
> {
  const { limit = 8, minScore = 0.3 } = options;
  const score = sql<number>`1 - (${cosineDistance(topics.embedding, embedding)})`;
  const rows = await db
    .select({
      id: topics.id,
      parentId: topics.parentId,
      title: topics.title,
      summary: topics.summary,
      score,
    })
    .from(topics)
    .where(
      and(eq(topics.userId, userId), isNotNull(topics.embedding), sql`${score} >= ${minScore}`),
    )
    .orderBy(desc(score))
    .limit(limit);
  return rows.map((r) => ({ ...r, score: Number(r.score) }));
}

export interface TopicSourceView {
  ref: number;
  thoughtId: string;
  title: string;
  body: string;
  itemId: string;
  source: { title: string | null; url: string | null };
}

/** The thoughts a page cites, by citation number. */
export async function listTopicSources(
  db: Database,
  userId: string,
  topicId: string,
): Promise<TopicSourceView[]> {
  const rows = await db
    .select({
      ref: topicSources.ref,
      thoughtId: thoughts.id,
      title: thoughts.title,
      body: thoughts.body,
      itemId: thoughts.itemId,
      sourceTitle: items.title,
      sourceUrl: items.sourceUrl,
    })
    .from(topicSources)
    .innerJoin(thoughts, eq(thoughts.id, topicSources.thoughtId))
    .innerJoin(items, eq(items.id, thoughts.itemId))
    .where(and(eq(topicSources.topicId, topicId), eq(thoughts.userId, userId)))
    .orderBy(asc(topicSources.ref));
  return rows.map(({ sourceTitle, sourceUrl, ...r }) => ({
    ...r,
    source: { title: sourceTitle, url: sourceUrl },
  }));
}

/** Pages that link here with `[[Title]]`. */
export async function listTopicBacklinks(
  db: Database,
  userId: string,
  topicId: string,
): Promise<{ id: string; title: string }[]> {
  return db
    .select({ id: topics.id, title: topics.title })
    .from(topicLinks)
    .innerJoin(topics, eq(topics.id, topicLinks.fromTopicId))
    .where(and(eq(topicLinks.toTopicId, topicId), eq(topics.userId, userId)))
    .orderBy(asc(topics.title));
}

/** Pages that cite a thought: where a thought has been written up. */
export async function listTopicsOfThought(
  db: Database,
  userId: string,
  thoughtId: string,
): Promise<{ id: string; title: string }[]> {
  return db
    .select({ id: topics.id, title: topics.title })
    .from(topicSources)
    .innerJoin(topics, eq(topics.id, topicSources.topicId))
    .where(and(eq(topicSources.thoughtId, thoughtId), eq(topics.userId, userId)))
    .orderBy(asc(topics.title));
}

export interface TopicWrite {
  /** Absent: a new page. */
  id?: string | undefined;
  /** The revision the text was based on; required with `id`. */
  revision?: number | undefined;
  parentId: string | null;
  title: string;
  summary: string;
  body: string;
  embedding: number[];
  /** New citations; numbers already on the page are kept as they are. */
  sources: { thoughtId: string; ref: number }[];
  /** Titles of other pages the text links to with `[[ ]]`; unknown titles are ignored. */
  linkTitles: string[];
  /** Set on creation only; a rewrite keeps the page's kind and person. */
  kind?: Topic["kind"] | undefined;
  personId?: string | null | undefined;
}

/**
 * Creates or rewrites one page with its new citations and `[[ ]]` links, in one transaction.
 * A rewrite based on an outdated revision throws TopicConflictError and changes nothing.
 * The text before a rewrite is kept in `topic_revisions`, so the change can be undone.
 */
export async function writeTopic(db: Database, userId: string, input: TopicWrite): Promise<Topic> {
  return db.transaction(async (tx) => {
    const now = new Date();
    const values = {
      parentId: input.parentId,
      title: input.title.trim(),
      summary: input.summary.trim(),
      body: input.body.trim(),
      embedding: input.embedding.length > 0 ? input.embedding : null,
      writtenAt: now,
    };
    let topic: Topic | undefined;
    if (input.id) {
      const [before] = await tx
        .select()
        .from(topics)
        .where(
          and(
            eq(topics.id, input.id),
            eq(topics.userId, userId),
            eq(topics.revision, input.revision ?? -1),
          ),
        )
        .for("update");
      if (!before) throw new TopicConflictError(input.id);
      await tx
        .insert(topicRevisions)
        .values({
          userId,
          topicId: before.id,
          revision: before.revision,
          title: before.title,
          summary: before.summary,
          body: before.body,
        })
        .onConflictDoNothing();
      [topic] = await tx
        .update(topics)
        .set({ ...values, revision: sql`${topics.revision} + 1`, updatedAt: now })
        .where(
          and(
            eq(topics.id, input.id),
            eq(topics.userId, userId),
            eq(topics.revision, input.revision ?? -1),
          ),
        )
        .returning();
      if (!topic) throw new TopicConflictError(input.id);
    } else {
      [topic] = await tx
        .insert(topics)
        .values({
          ...values,
          userId,
          kind: input.kind ?? "topic",
          personId: input.personId ?? null,
        })
        .returning();
      if (!topic) throw new Error("topic insert returned no row");
    }
    const topicId = topic.id;

    if (input.sources.length > 0) {
      // Only the user's own thoughts can be cited.
      const own = await tx
        .select({ id: thoughts.id })
        .from(thoughts)
        .where(
          and(
            eq(thoughts.userId, userId),
            inArray(
              thoughts.id,
              input.sources.map((s) => s.thoughtId),
            ),
          ),
        );
      const allowed = new Set(own.map((r) => r.id));
      const rows = input.sources
        .filter((s) => allowed.has(s.thoughtId))
        .map((s) => ({ topicId, thoughtId: s.thoughtId, ref: s.ref }));
      if (rows.length > 0) await tx.insert(topicSources).values(rows).onConflictDoNothing();
    }

    await tx.delete(topicLinks).where(eq(topicLinks.fromTopicId, topicId));
    const titles = [...new Set(input.linkTitles.map((t) => t.trim().toLowerCase()))].filter(
      Boolean,
    );
    if (titles.length > 0) {
      const targets = await tx
        .select({ id: topics.id })
        .from(topics)
        .where(
          and(
            eq(topics.userId, userId),
            ne(topics.id, topicId),
            inArray(sql`lower(${topics.title})`, titles),
          ),
        );
      if (targets.length > 0)
        await tx
          .insert(topicLinks)
          .values(targets.map((t) => ({ fromTopicId: topicId, toTopicId: t.id })))
          .onConflictDoNothing();
    }
    return topic;
  });
}

/** Highest citation number used on a page, 0 for none. */
export async function maxTopicRef(db: Database, topicId: string): Promise<number> {
  const [row] = await db
    .select({ max: sql<number | null>`max(${topicSources.ref})` })
    .from(topicSources)
    .where(eq(topicSources.topicId, topicId));
  return Number(row?.max ?? 0);
}

/** Records whose thoughts are extracted but not yet written into pages, oldest first. */
export async function listItemsWithoutTopics(
  db: Database,
  limit = 5,
): Promise<{ id: string; userId: string }[]> {
  return db
    .select({ id: items.id, userId: items.userId })
    .from(items)
    .where(and(isNotNull(items.thoughtsAt), isNull(items.topicsAt)))
    .orderBy(asc(items.createdAt))
    .limit(limit);
}

export async function markItemTopics(db: Database, userId: string, itemId: string): Promise<void> {
  await db
    .update(items)
    .set({ topicsAt: new Date() })
    .where(and(eq(items.id, itemId), eq(items.userId, userId)));
}

/** A record's thoughts that should go into pages: not dismissed. */
export async function listThoughtsForTopics(
  db: Database,
  userId: string,
  itemId: string,
): Promise<{ id: string; title: string; body: string; userTake: string | null }[]> {
  return db
    .select({
      id: thoughts.id,
      title: thoughts.title,
      body: thoughts.body,
      userTake: thoughts.userTake,
    })
    .from(thoughts)
    .where(
      and(
        eq(thoughts.userId, userId),
        eq(thoughts.itemId, itemId),
        ne(thoughts.status, "dismissed"),
      ),
    )
    .orderBy(asc(thoughts.createdAt));
}

export interface TopicLintStats {
  /** Pages written (created or added to) in the window. */
  updated: { id: string; title: string; created: boolean }[];
  /** Pages whose text flags a contradiction between sources. */
  contradictions: { id: string; title: string }[];
  /** Pages not touched for a long time, oldest first. */
  stale: { id: string; title: string; writtenAt: Date }[];
  /** Older pages built from a single thought and linked from nowhere. */
  thin: { id: string; title: string }[];
}

/** The facts the weekly topic check is made of; no AI involved. */
export async function topicLintStats(
  db: Database,
  userId: string,
  window: { from: Date; to: Date },
  options: { staleBefore: Date; limit?: number },
): Promise<TopicLintStats> {
  const limit = options.limit ?? 3;
  const rows = await db
    .select({
      id: topics.id,
      title: topics.title,
      body: topics.body,
      writtenAt: topics.writtenAt,
      createdAt: topics.createdAt,
      sources: sql<number>`(select count(*) from ${topicSources} s where s.topic_id = ${topics.id})`,
      inbound: sql<number>`(select count(*) from ${topicLinks} l where l.to_topic_id = ${topics.id})`,
      children: sql<number>`(select count(*) from ${topics} c where c.parent_id = ${topics.id})`,
    })
    .from(topics)
    .where(eq(topics.userId, userId))
    .orderBy(asc(topics.writtenAt));
  const inWindow = (d: Date) => d >= window.from && d < window.to;
  return {
    updated: rows
      .filter((r) => inWindow(r.writtenAt))
      .map((r) => ({ id: r.id, title: r.title, created: inWindow(r.createdAt) })),
    contradictions: rows
      .filter((r) => r.body.includes("Противоречие"))
      .slice(0, limit)
      .map(({ id, title }) => ({ id, title })),
    stale: rows
      .filter((r) => r.writtenAt < options.staleBefore)
      .slice(0, limit)
      .map(({ id, title, writtenAt }) => ({ id, title, writtenAt })),
    thin: rows
      .filter(
        (r) =>
          Number(r.sources) <= 1 &&
          Number(r.inbound) === 0 &&
          Number(r.children) === 0 &&
          r.createdAt < window.from,
      )
      .slice(0, limit)
      .map(({ id, title }) => ({ id, title })),
  };
}

/** Every page with its text and citations, for the Markdown export. */
export async function listTopicsForExport(db: Database, userId: string) {
  const [pages, sources] = await Promise.all([
    db
      .select({
        id: topics.id,
        parentId: topics.parentId,
        title: topics.title,
        summary: topics.summary,
        body: topics.body,
        writtenAt: topics.writtenAt,
      })
      .from(topics)
      .where(eq(topics.userId, userId))
      .orderBy(asc(topics.title)),
    db
      .select({
        topicId: topicSources.topicId,
        ref: topicSources.ref,
        title: thoughts.title,
        sourceTitle: items.title,
        url: items.sourceUrl,
      })
      .from(topicSources)
      .innerJoin(topics, eq(topics.id, topicSources.topicId))
      .innerJoin(thoughts, eq(thoughts.id, topicSources.thoughtId))
      .innerJoin(items, eq(items.id, thoughts.itemId))
      .where(eq(topics.userId, userId)),
  ]);
  return { pages, sources };
}
