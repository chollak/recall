"use server";

import { wipeUserData } from "@recall/db";
import { newRequestId } from "@recall/observability";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, getLogger } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { WIPE_WORD } from "./wipe-word";

const wipeForm = z.object({ confirm: z.string().trim().toLowerCase() });

/** Deletes all of the signed-in user's records, people and reminders. */
export async function wipeData(form: FormData): Promise<void> {
  const { confirm } = wipeForm.parse(Object.fromEntries(form));
  if (confirm !== WIPE_WORD) redirect("/import?wipe=confirm");
  const user = await requireUser();
  const result = await wipeUserData(getDb().db, user.id);
  getLogger().info({ request_id: newRequestId(), user_id: user.id, ...result }, "data wiped");
  revalidatePath("/", "layout");
  redirect("/import?wipe=done");
}
