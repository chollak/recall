"use server";

import { deleteItem, retryFailedItem } from "@recall/db";
import { newRequestId } from "@recall/observability";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, getLogger } from "@/server/runtime";
import { requireUser } from "@/server/session";

const itemForm = z.object({ itemId: z.uuid() });
const removeForm = itemForm.extend({ back: z.literal("feed").optional() });

/** Deletes one record of the signed-in user. */
export async function removeItem(form: FormData): Promise<void> {
  const { itemId, back } = removeForm.parse(Object.fromEntries(form));
  const user = await requireUser();
  const ok = await deleteItem(getDb().db, user.id, itemId);
  getLogger().info(
    { request_id: newRequestId(), user_id: user.id, item_id: itemId, ok },
    "item deleted",
  );
  revalidatePath("/", "layout");
  // Deleted from its own page: that page no longer exists.
  if (back === "feed") redirect("/");
}

/** Sends a failed record back for another AI pass. */
export async function retryItem(form: FormData): Promise<void> {
  const { itemId } = itemForm.parse(Object.fromEntries(form));
  const user = await requireUser();
  const ok = await retryFailedItem(getDb().db, user.id, itemId);
  getLogger().info(
    { request_id: newRequestId(), user_id: user.id, item_id: itemId, ok },
    "item retry requested",
  );
  revalidatePath("/", "layout");
}
