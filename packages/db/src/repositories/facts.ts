import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Database } from "../client";
import { topicFacts, topicRevisions, topics } from "../schema";

export type TopicFact = typeof topicFacts.$inferSelect;
export type TopicRevision = typeof topicRevisions.$inferSelect;

export interface NewFact {
  statement: string;
  observedAt: Date;
  thoughtId?: string | null | undefined;
  itemId?: string | null | undefined;
  /** Facts on the same page this one replaces; they move to the page's history. */
  supersedes?: string[] | undefined;
}

/**
 * Adds facts to one of the user's pages in one transaction. A replaced fact is not deleted:
 * it gets `supersededAt` and a pointer to the fact that replaced it. Ids that are not
 * current facts of this page are ignored. Returns the new facts in input order.
 */
export async function addFacts(
  db: Database,
  userId: string,
  topicId: string,
  facts: NewFact[],
  now = new Date(),
): Promise<TopicFact[]> {
  const fresh = facts
    .map((f) => ({ ...f, statement: f.statement.trim() }))
    .filter((f) => f.statement);
  if (fresh.length === 0) return [];
  return db.transaction(async (tx) => {
    const [page] = await tx
      .select({ id: topics.id })
      .from(topics)
      .where(and(eq(topics.id, topicId), eq(topics.userId, userId)));
    if (!page) throw new Error(`topic ${topicId} not found for user`);
    const added = await tx
      .insert(topicFacts)
      .values(
        fresh.map((f) => ({
          userId,
          topicId,
          statement: f.statement,
          observedAt: f.observedAt,
          thoughtId: f.thoughtId ?? null,
          itemId: f.itemId ?? null,
        })),
      )
      .returning();
    for (const [i, fact] of fresh.entries()) {
      const by = added[i];
      const old = (fact.supersedes ?? []).filter((id) => !added.some((a) => a.id === id));
      if (!by || old.length === 0) continue;
      await tx
        .update(topicFacts)
        .set({ supersededAt: now, supersededBy: by.id })
        .where(
          and(
            eq(topicFacts.userId, userId),
            eq(topicFacts.topicId, topicId),
            isNull(topicFacts.supersededAt),
            inArray(topicFacts.id, old),
          ),
        );
    }
    return added;
  });
}

/** A page's facts: what holds now (newest first) and what was replaced (latest change first). */
export async function listFacts(
  db: Database,
  userId: string,
  topicId: string,
): Promise<{ current: TopicFact[]; history: TopicFact[] }> {
  const where = and(eq(topicFacts.userId, userId), eq(topicFacts.topicId, topicId));
  const [current, history] = await Promise.all([
    db
      .select()
      .from(topicFacts)
      .where(and(where, isNull(topicFacts.supersededAt)))
      .orderBy(desc(topicFacts.observedAt), desc(topicFacts.createdAt)),
    db
      .select()
      .from(topicFacts)
      .where(and(where, isNotNull(topicFacts.supersededAt)))
      .orderBy(desc(topicFacts.supersededAt), desc(topicFacts.observedAt)),
  ]);
  return { current, history };
}

/** Earlier texts of a page, newest first. */
export async function listTopicRevisions(
  db: Database,
  userId: string,
  topicId: string,
  limit = 20,
): Promise<TopicRevision[]> {
  return db
    .select()
    .from(topicRevisions)
    .where(and(eq(topicRevisions.userId, userId), eq(topicRevisions.topicId, topicId)))
    .orderBy(desc(topicRevisions.revision))
    .limit(limit);
}
