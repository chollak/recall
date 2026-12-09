"use server";

import { ContactsAuthError, checkICloudLogin } from "@recall/core/contacts";
import { createSecretBox } from "@recall/core/secret-box";
import {
  deleteContactAccount,
  getPerson,
  requestContactSync,
  saveContactAccount,
  setSelfPerson,
} from "@recall/db";
import { newRequestId } from "@recall/observability";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getCredentialsSecret, getDb, getLogger } from "@/server/runtime";
import { requireUser } from "@/server/session";

const connectForm = z.object({
  username: z.email().max(200),
  // Apple shows app passwords as xxxx-xxxx-xxxx-xxxx; spaces from copying are dropped.
  password: z
    .string()
    .transform((p) => p.replace(/\s+/g, ""))
    .pipe(z.string().min(8).max(64)),
});

const log = (fields: Record<string, unknown>, message: string) =>
  getLogger().info({ request_id: newRequestId(), ...fields }, message);

/** Checks the Apple ID and app password with iCloud, then stores the password encrypted. */
export async function connectContacts(form: FormData): Promise<void> {
  const user = await requireUser();
  const parsed = connectForm.safeParse(Object.fromEntries(form));
  if (!parsed.success) redirect("/import?contacts=invalid#contacts");
  const secret = getCredentialsSecret();
  if (!secret) redirect("/import?contacts=nokey#contacts");
  let outcome: "ok" | "auth" | "failed" = "ok";
  try {
    await checkICloudLogin(parsed.data);
  } catch (err) {
    outcome = err instanceof ContactsAuthError ? "auth" : "failed";
    getLogger().warn(
      { request_id: newRequestId(), user_id: user.id, err },
      "icloud login check failed",
    );
  }
  if (outcome === "ok") {
    await saveContactAccount(getDb().db, user.id, {
      username: parsed.data.username,
      secret: createSecretBox(secret).seal(parsed.data.password),
    });
  }
  log({ user_id: user.id, outcome }, "contacts connect");
  revalidatePath("/", "layout");
  redirect(`/import?contacts=${outcome}#contacts`);
}

export async function syncContactsNow(): Promise<void> {
  const user = await requireUser();
  await requestContactSync(getDb().db, user.id);
  log({ user_id: user.id }, "contacts sync requested");
  revalidatePath("/import");
  redirect("/import?contacts=queued#contacts");
}

export async function disconnectContacts(): Promise<void> {
  const user = await requireUser();
  await deleteContactAccount(getDb().db, user.id);
  log({ user_id: user.id }, "contacts disconnected");
  revalidatePath("/", "layout");
  redirect("/import?contacts=off#contacts");
}

const selfForm = z.object({ personId: z.union([z.uuid(), z.literal("")]) });

/** «Это я»: relations on this card become who people are to the user. */
export async function chooseSelf(form: FormData): Promise<void> {
  const user = await requireUser();
  const { personId } = selfForm.parse(Object.fromEntries(form));
  const db = getDb().db;
  const id = personId && (await getPerson(db, user.id, personId)) ? personId : null;
  await setSelfPerson(db, user.id, id);
  await requestContactSync(db, user.id);
  log({ user_id: user.id, self: Boolean(id) }, "self card chosen");
  revalidatePath("/", "layout");
  redirect("/import?contacts=queued#contacts");
}
