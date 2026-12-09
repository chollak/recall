import { deleteSession } from "@recall/db";
import { cookies } from "next/headers";
import { seeOther } from "@/server/redirect";
import { getDb } from "@/server/runtime";
import { SESSION_COOKIE } from "@/server/session";

export async function POST() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await deleteSession(getDb().db, token);
  jar.delete(SESSION_COOKIE);
  return seeOther("/login");
}
