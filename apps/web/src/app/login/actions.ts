"use server";

import { createLoginRequest } from "@recall/db";
import { getBotUsername, getDb } from "@/server/runtime";

export async function startLogin(): Promise<{ requestId: string; botLink: string }> {
  const { id, code } = await createLoginRequest(getDb().db);
  return { requestId: id, botLink: `https://t.me/${getBotUsername()}?start=login_${code}` };
}
