import { consumeLoginRequest } from "@recall/db";
import { cookies } from "next/headers";
import { z } from "zod";
import { getDb } from "@/server/runtime";
import { SESSION_COOKIE, sessionCookieOptions } from "@/server/session";

export const dynamic = "force-dynamic";

/** Polled by the login page; sets the session cookie once the bot confirmed the request. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return Response.json({ status: "invalid" }, { status: 400 });
  const result = await consumeLoginRequest(getDb().db, id.data);
  if (!result) return Response.json({ status: "pending" });
  (await cookies()).set(SESSION_COOKIE, result.token, sessionCookieOptions);
  return Response.json({ status: "ok" });
}
