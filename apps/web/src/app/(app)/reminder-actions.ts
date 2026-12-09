"use server";

import { closeReminder, snoozeReminder } from "@recall/db";
import { newRequestId } from "@recall/observability";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, getLogger } from "@/server/runtime";
import { requireUser } from "@/server/session";

const DAY_MS = 86_400_000;

const reminderForm = z.object({
  reminderId: z.uuid(),
  action: z.enum(["done", "cancel", "tomorrow"]),
});

/** Done, cancel, or move a reminder 24 hours later (from its time, or from now if that has passed). */
export async function updateReminder(form: FormData): Promise<void> {
  const { reminderId, action } = reminderForm.parse(Object.fromEntries(form));
  const user = await requireUser();
  const { db } = getDb();
  let ok: boolean;
  if (action === "tomorrow") {
    const at = Number(form.get("remindAt"));
    const base = Number.isFinite(at) && at > Date.now() ? at : Date.now();
    ok = await snoozeReminder(db, user.id, reminderId, new Date(base + DAY_MS));
  } else {
    ok = await closeReminder(db, user.id, reminderId, action === "done" ? "done" : "cancelled");
  }
  getLogger().info(
    { request_id: newRequestId(), user_id: user.id, reminder_id: reminderId, action, ok },
    "reminder updated",
  );
  revalidatePath("/", "layout");
}
