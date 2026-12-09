import { createSession, upsertTelegramUser } from "@recall/db";
import { cookies } from "next/headers";
import { seeOther } from "@/server/redirect";
import { getDb } from "@/server/runtime";
import { SESSION_COOKIE, sessionCookieOptions } from "@/server/session";

export const dynamic = "force-dynamic";

/** Local and e2e login without Telegram. Never available in production. */
export async function GET() {
  if (process.env.NODE_ENV === "production") return new Response("Not found", { status: 404 });
  const { db } = getDb();
  const user = await upsertTelegramUser(db, { telegramId: 1, displayName: "Dev" });
  (await cookies()).set(SESSION_COOKIE, await createSession(db, user.id), sessionCookieOptions);
  return seeOther("/");
}
