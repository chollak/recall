import { eq } from "drizzle-orm";
import type { Database } from "../client";
import { users } from "../schema";

export type User = typeof users.$inferSelect;

/** Find the user behind a Telegram account, creating it on first contact. */
export async function upsertTelegramUser(
  db: Database,
  input: { telegramId: number; displayName?: string | null },
): Promise<User> {
  const [user] = await db
    .insert(users)
    .values({ telegramId: input.telegramId, displayName: input.displayName ?? null })
    .onConflictDoUpdate({
      target: users.telegramId,
      set: { displayName: input.displayName ?? null },
    })
    .returning();
  if (!user) throw new Error("upsertTelegramUser returned no row");
  return user;
}

export async function getUserById(db: Database, id: string): Promise<User | undefined> {
  const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return user;
}
