import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import type { Database } from "../client";
import { loginRequests, sessions, users } from "../schema";
import type { User } from "./users";

const LOGIN_TTL_MS = 10 * 60 * 1000;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const token = (bytes: number) => randomBytes(bytes).toString("base64url");
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** Starts a web login; the code goes into the bot deep link, the id stays in the browser. */
export async function createLoginRequest(
  db: Database,
  now = new Date(),
): Promise<{ id: string; code: string }> {
  const code = token(12);
  const [row] = await db
    .insert(loginRequests)
    .values({ code, expiresAt: new Date(now.getTime() + LOGIN_TTL_MS) })
    .returning({ id: loginRequests.id, code: loginRequests.code });
  if (!row) throw new Error("createLoginRequest returned no row");
  return row;
}

/** Called by the bot when the user taps Start; false if the code is unknown, used or expired. */
export async function confirmLoginRequest(
  db: Database,
  code: string,
  userId: string,
  now = new Date(),
): Promise<boolean> {
  const rows = await db
    .update(loginRequests)
    .set({ status: "confirmed", userId })
    .where(
      and(
        eq(loginRequests.code, code),
        eq(loginRequests.status, "pending"),
        gt(loginRequests.expiresAt, now),
      ),
    )
    .returning({ id: loginRequests.id });
  return rows.length === 1;
}

/** Exchanges a confirmed request for a session exactly once. */
export async function consumeLoginRequest(
  db: Database,
  id: string,
  now = new Date(),
): Promise<{ token: string; userId: string } | undefined> {
  const [row] = await db
    .update(loginRequests)
    .set({ status: "consumed" })
    .where(
      and(
        eq(loginRequests.id, id),
        eq(loginRequests.status, "confirmed"),
        gt(loginRequests.expiresAt, now),
      ),
    )
    .returning({ userId: loginRequests.userId });
  if (!row?.userId) return undefined;
  return { token: await createSession(db, row.userId, now), userId: row.userId };
}

export async function createSession(db: Database, userId: string, now = new Date()) {
  const value = token(32);
  await db.insert(sessions).values({
    userId,
    tokenHash: sha256(value),
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
  });
  return value;
}

export async function getSessionUser(
  db: Database,
  sessionToken: string,
  now = new Date(),
): Promise<User | undefined> {
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, sha256(sessionToken)), gt(sessions.expiresAt, now)))
    .limit(1);
  return row?.user;
}

export async function deleteSession(db: Database, sessionToken: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, sha256(sessionToken)));
}
