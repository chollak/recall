"use server";

import { PROFILE_MAX_CHARS, setProfile } from "@recall/db";
import { newRequestId } from "@recall/observability";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, getLogger } from "@/server/runtime";
import { requireUser } from "@/server/session";

const profileForm = z.object({ profile: z.string().max(PROFILE_MAX_CHARS * 2) });

/** The owner profile the AI keeps; the user can fix or clear it. An empty field clears it. */
export async function saveProfile(form: FormData): Promise<void> {
  const input = profileForm.parse({ profile: form.get("profile") ?? "" });
  const user = await requireUser();
  await setProfile(getDb().db, user.id, input.profile);
  getLogger().info(
    { request_id: newRequestId(), user_id: user.id, chars: input.profile.trim().length },
    "owner profile saved",
  );
  revalidatePath("/import");
}
