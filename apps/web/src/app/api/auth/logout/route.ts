import { deleteSession } from "@recall/db";
import { cookies } from "next/headers";
import { getDb } from "@/server/runtime";
import { SESSION_COOKIE } from "@/server/session";

export async function POST(req: Request) {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await deleteSession(getDb().db, token);
  jar.delete(SESSION_COOKIE);
  return Response.redirect(new URL("/login", req.url), 303);
}
