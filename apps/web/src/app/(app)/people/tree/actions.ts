"use server";

import { removeDemoFamily, seedDemoFamily } from "@recall/db";
import { newRequestId } from "@recall/observability";
import { revalidatePath } from "next/cache";
import { getDb, getLogger } from "@/server/runtime";
import { requireUser } from "@/server/session";

/** Adds a made-up family so the tree can be previewed before real relations are filled in. */
export async function addDemoFamily(): Promise<void> {
  const user = await requireUser();
  const count = await seedDemoFamily(getDb().db, user.id);
  getLogger().info({ request_id: newRequestId(), user_id: user.id, count }, "demo family added");
  revalidatePath("/people", "layout");
}

export async function dropDemoFamily(): Promise<void> {
  const user = await requireUser();
  await removeDemoFamily(getDb().db, user.id);
  getLogger().info({ request_id: newRequestId(), user_id: user.id }, "demo family removed");
  revalidatePath("/people", "layout");
}
