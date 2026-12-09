"use server";

import { removeDemoData, seedDemoData } from "@recall/db";
import { newRequestId } from "@recall/observability";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, getLogger } from "@/server/runtime";
import { requireUser } from "@/server/session";

/** Fills the signed-in user's base with demo records tagged «демо»; re-running replaces them. */
export async function addDemo(): Promise<void> {
  const user = await requireUser();
  const result = await seedDemoData(getDb().db, user.id);
  getLogger().info({ request_id: newRequestId(), user_id: user.id, ...result }, "demo added");
  revalidatePath("/", "layout");
  redirect("/import?demo=added");
}

/** Deletes only demo records; the user's own items and people stay. */
export async function removeDemo(): Promise<void> {
  const user = await requireUser();
  await removeDemoData(getDb().db, user.id);
  getLogger().info({ request_id: newRequestId(), user_id: user.id }, "demo removed");
  revalidatePath("/", "layout");
  redirect("/import?demo=removed");
}
