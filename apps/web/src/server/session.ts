import { getSessionUser, SESSION_TTL_MS, type User } from "@recall/db";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "./runtime";

export const SESSION_COOKIE = "recall_session";

export const sessionCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: SESSION_TTL_MS / 1000,
};

export async function getCurrentUser(): Promise<User | undefined> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? getSessionUser(getDb().db, token) : undefined;
}

/** For pages behind login: sends anonymous visitors to /login. */
export async function requireUser(): Promise<User> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}
