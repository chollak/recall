"use server";

import { setBriefSettings } from "@recall/db";
import { newRequestId } from "@recall/observability";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, getLogger } from "@/server/runtime";
import { requireUser } from "@/server/session";

const briefForm = z.object({
  enabled: z.literal("on").optional(),
  hour: z.coerce.number().int().min(5).max(12),
});

/** Morning brief on/off and the hour it comes at. */
export async function saveBriefSettings(form: FormData): Promise<void> {
  const input = briefForm.parse(Object.fromEntries(form));
  const user = await requireUser();
  const settings = { enabled: input.enabled === "on", hour: input.hour };
  await setBriefSettings(getDb().db, user.id, settings);
  getLogger().info(
    { request_id: newRequestId(), user_id: user.id, ...settings },
    "brief settings saved",
  );
  revalidatePath("/import");
}
