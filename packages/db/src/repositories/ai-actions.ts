import { and, desc, eq, gte } from "drizzle-orm";
import type { Database } from "../client";
import { aiActions } from "../schema";

/** One change Recall made by itself, as the web shows it. Undo itself runs in the Go program. */
export interface AiActionView {
  id: string;
  kind: string;
  summary: string;
  createdAt: Date;
  undoneAt: Date | null;
  /** Where the change can be seen: the page that was rewritten, the card that was kept. */
  href: string | null;
}

/** Link to what an action changed, read from its undo payload (written by go/internal/store). */
export function actionHref(kind: string, undo: unknown): string | null {
  if (typeof undo !== "object" || undo === null) return null;
  const u = undo as Record<string, unknown>;
  if (kind === "update_topic" && typeof u.topic_id === "string") return `/topics/${u.topic_id}`;
  if (kind === "merge_people") {
    const keep = u.keep as Record<string, unknown> | undefined;
    if (keep && typeof keep.id === "string") return `/people/${keep.id}`;
  }
  return null;
}

/** The user's AI actions, newest first; `since` keeps only the recent ones. */
export async function listAiActions(
  db: Database,
  userId: string,
  options: { since?: Date; limit?: number } = {},
): Promise<AiActionView[]> {
  const rows = await db
    .select()
    .from(aiActions)
    .where(
      and(
        eq(aiActions.userId, userId),
        options.since ? gte(aiActions.createdAt, options.since) : undefined,
      ),
    )
    .orderBy(desc(aiActions.createdAt))
    .limit(options.limit ?? 50);
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    summary: r.summary,
    createdAt: r.createdAt,
    undoneAt: r.undoneAt,
    href: actionHref(r.kind, r.undo),
  }));
}
