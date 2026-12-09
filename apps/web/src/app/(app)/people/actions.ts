"use server";

import { connectOwnPeople, mergePeople, setPersonKnown } from "@recall/db";
import { newRequestId } from "@recall/observability";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, getLogger } from "@/server/runtime";
import { requireUser } from "@/server/session";

const uuid = z.uuid();

const knownSchema = z.object({ personId: uuid, known: z.enum(["true", "false"]) });
const connectSchema = z.object({
  personId: uuid,
  otherId: uuid,
  relation: z.string().trim().max(100),
});
const mergeSchema = z.object({ personId: uuid, otherId: uuid });

async function run(
  action: string,
  fields: Record<string, unknown>,
  apply: (userId: string) => Promise<boolean>,
): Promise<void> {
  const user = await requireUser();
  const ok = await apply(user.id);
  getLogger().info(
    { request_id: newRequestId(), user_id: user.id, action, ok, ...fields },
    "people edited",
  );
  revalidatePath("/people");
}

/** Marks a person as known personally or only through others. */
export async function toggleKnown(form: FormData): Promise<void> {
  const input = knownSchema.parse(Object.fromEntries(form));
  await run("known", { person_id: input.personId }, (userId) =>
    setPersonKnown(getDb().db, userId, input.personId, input.known === "true"),
  );
}

/** Records that two people know each other. */
export async function connect(form: FormData): Promise<void> {
  const input = connectSchema.parse(Object.fromEntries(form));
  await run("connect", { person_id: input.personId, other_id: input.otherId }, (userId) =>
    connectOwnPeople(getDb().db, userId, input.personId, input.otherId, input.relation || null),
  );
}

/** Folds a duplicate card into this one. */
export async function merge(form: FormData): Promise<void> {
  const input = mergeSchema.parse(Object.fromEntries(form));
  await run("merge", { person_id: input.personId, other_id: input.otherId }, (userId) =>
    mergePeople(getDb().db, userId, input.personId, input.otherId),
  );
}
