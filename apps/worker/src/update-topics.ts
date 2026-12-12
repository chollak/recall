import { AiOutputError, type AiProvider } from "@recall/ai";
import {
  type CandidateTopic,
  citedRefs,
  lostTooMuch,
  renumberCitations,
  rewriteTopic,
  routeThoughts,
  type SourceThought,
  type TopicPlan,
  topicEmbeddingInput,
  wikiLinks,
} from "@recall/core/topics";
import {
  type Database,
  findSimilarTopics,
  findTopicByTitle,
  getItem,
  getTopic,
  listThoughtsForTopics,
  listTopicSources,
  listTopics,
  markItemTopics,
  maxTopicRef,
  type Topic,
  writeTopic,
} from "@recall/db";
import { type Logger, withContextFields } from "@recall/observability";

export interface TopicDeps {
  db: Database;
  ai: AiProvider;
  logger: Logger;
}

/** Pages this close to the record are offered to the model; the rest are too far to matter. */
const CANDIDATE_MIN_SCORE = 0.25;

type ThoughtRow = SourceThought & { id: string };

/**
 * Writes a record's thoughts into 1–3 topic pages, creating pages when no existing one fits.
 * A page that grew too long gets a subtopic moved onto its own child page.
 * Returns the number of pages written.
 */
export function updateItemTopics(
  deps: TopicDeps,
  job: { itemId: string; userId: string },
): Promise<number> {
  return withContextFields({ itemId: job.itemId, userId: job.userId }, async () => {
    const { db, ai, logger } = deps;
    const item = await getItem(db, job.userId, job.itemId);
    // Thoughts come first; the sweep brings the record back once they are extracted.
    if (!item?.thoughtsAt || item.topicsAt) return 0;
    const thoughts = await listThoughtsForTopics(db, job.userId, job.itemId);
    if (thoughts.length === 0) {
      await markItemTopics(db, job.userId, job.itemId);
      return 0;
    }
    const [vector] = await ai.embed([thoughts.map((t) => `${t.title}\n${t.body}`).join("\n")], {
      purpose: "embed_topic",
      userId: job.userId,
    });
    const similar = vector
      ? await findSimilarTopics(db, job.userId, vector, {
          limit: 12,
          minScore: CANDIDATE_MIN_SCORE,
        })
      : [];
    const candidates = await withParents(db, job.userId, similar);

    let plans: TopicPlan[] = [];
    try {
      plans = await routeThoughts(ai, { userId: job.userId, thoughts, candidates });
    } catch (err) {
      if (!(err instanceof AiOutputError)) throw err;
      logger.warn({ err }, "topic routing gave no usable answer");
    }

    let written = 0;
    for (const plan of plans) {
      const picked = plan.thoughts.flatMap((n) => thoughts[n - 1] ?? []);
      try {
        written += await applyPlan(deps, job.userId, plan, picked);
      } catch (err) {
        // A bad answer for one page should not hold back the others; the page catches up later.
        if (!(err instanceof AiOutputError)) throw err;
        logger.warn({ err }, "topic rewrite gave no usable answer");
      }
    }
    await markItemTopics(db, job.userId, job.itemId);
    logger.info({ pages: written, plans: plans.length }, "topics updated");
    return written;
  });
}

/** Adds each candidate's parent, so the model sees the overview page too. */
async function withParents(
  db: Database,
  userId: string,
  similar: { id: string; parentId: string | null; title: string; summary: string }[],
): Promise<CandidateTopic[]> {
  const out = new Map<string, CandidateTopic>(similar.map((s) => [s.id, s]));
  for (const s of similar) {
    if (!s.parentId || out.has(s.parentId)) continue;
    const parent = await getTopic(db, userId, s.parentId);
    if (parent) out.set(parent.id, parent);
  }
  return [...out.values()];
}

async function applyPlan(
  deps: TopicDeps,
  userId: string,
  plan: TopicPlan,
  picked: ThoughtRow[],
): Promise<number> {
  const { db, ai, logger } = deps;
  let topic: Topic | undefined =
    plan.kind === "existing"
      ? await getTopic(db, userId, plan.topicId)
      : await findTopicByTitle(db, userId, plan.title);
  if (plan.kind === "existing" && !topic) return 0;

  const already = topic ? await listTopicSources(db, userId, topic.id) : [];
  const known = new Set(already.map((s) => s.thoughtId));
  const fresh = picked.filter((t) => !known.has(t.id));
  if (fresh.length === 0) return 0;
  const base = topic ? await maxTopicRef(db, topic.id) : 0;
  const sources = fresh.map((t, i) => ({ ...t, ref: base + i + 1 }));

  const title = topic?.title ?? (plan.kind === "new" ? plan.title : "");
  const others = (await listTopics(db, userId)).map((t) => t.title).filter((t) => t !== title);
  const rewrite = await rewriteTopic(ai, {
    userId,
    title,
    summary: topic?.summary ?? (plan.kind === "new" ? plan.summary : ""),
    body: topic?.body ?? "",
    sources,
    otherTitles: others,
  });
  if (topic && lostTooMuch(topic.body, rewrite)) {
    logger.warn(
      { topicId: topic.id, before: topic.body.length, after: rewrite.body.length },
      "topic rewrite dropped too much text, skipped",
    );
    return 0;
  }

  const splitTitle = rewrite.split?.title;
  const [embedding] = await ai.embed([topicEmbeddingInput({ title, summary: rewrite.summary })], {
    purpose: "embed_topic",
    userId,
  });
  topic = await writeTopic(db, userId, {
    id: topic?.id,
    revision: topic?.revision,
    parentId: topic ? topic.parentId : plan.kind === "new" ? plan.parentId : null,
    title,
    summary: rewrite.summary,
    body: rewrite.body,
    embedding: embedding ?? [],
    sources: sources.map((s) => ({ thoughtId: s.id, ref: s.ref })),
    // The split-out page does not exist yet; its link is saved once it does.
    linkTitles: wikiLinks(rewrite.body).filter((t) => t !== splitTitle),
  });
  if (!rewrite.split || !splitTitle) return 1;

  const child = await writeSplit(deps, userId, topic, rewrite.split);
  if (child) {
    // Re-save the parent so its `[[child]]` link is recorded.
    await writeTopic(db, userId, {
      id: topic.id,
      revision: topic.revision,
      parentId: topic.parentId,
      title: topic.title,
      summary: topic.summary,
      body: topic.body,
      embedding: embedding ?? [],
      sources: [],
      linkTitles: wikiLinks(topic.body),
    });
  }
  return child ? 2 : 1;
}

/** Moves a subtopic onto its own child page, with citations renumbered from 1. */
async function writeSplit(
  deps: TopicDeps,
  userId: string,
  parent: Topic,
  split: { title: string; summary: string; body: string },
): Promise<Topic | undefined> {
  const { db, ai, logger } = deps;
  if (await findTopicByTitle(db, userId, split.title)) {
    logger.warn({ title: split.title }, "split page title already taken, kept in parent");
    return undefined;
  }
  const parentSources = new Map(
    (await listTopicSources(db, userId, parent.id)).map((s) => [s.ref, s.thoughtId]),
  );
  const map = new Map<number, number>();
  const sources: { thoughtId: string; ref: number }[] = [];
  for (const ref of citedRefs(split.body)) {
    const thoughtId = parentSources.get(ref);
    if (!thoughtId) continue;
    map.set(ref, sources.length + 1);
    sources.push({ thoughtId, ref: sources.length + 1 });
  }
  const body = renumberCitations(split.body, map);
  const [embedding] = await ai.embed([topicEmbeddingInput(split)], {
    purpose: "embed_topic",
    userId,
  });
  const child = await writeTopic(db, userId, {
    parentId: parent.id,
    title: split.title,
    summary: split.summary,
    body,
    embedding: embedding ?? [],
    sources,
    linkTitles: wikiLinks(body),
  });
  logger.info({ topicId: child.id, parentId: parent.id }, "subtopic moved to its own page");
  return child;
}
