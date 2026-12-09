"use server";

import {
  connectOwnPeople,
  createPerson,
  deletePerson,
  mergePeople,
  setPersonKnown,
  updatePerson,
} from "@recall/db";
import { newRequestId } from "@recall/observability";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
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
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null);
const fieldsSchema = z.object({
  name: z.string().trim().min(1).max(100),
  notes: optionalText(500),
  howMet: optionalText(300),
});
const addSchema = fieldsSchema.extend({ known: z.enum(["true", "false"]).default("true") });
const editSchema = fieldsSchema.extend({ personId: uuid });
const removeSchema = z.object({ personId: uuid });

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
  revalidatePath("/people", "layout");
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

/** Adds a person by hand (or opens the existing card with that name). */
export async function addPerson(form: FormData): Promise<void> {
  const { known, ...fields } = addSchema.parse(Object.fromEntries(form));
  const user = await requireUser();
  const { person, created } = await createPerson(getDb().db, user.id, {
    ...fields,
    knownDirectly: known === "true",
  });
  getLogger().info(
    { request_id: newRequestId(), user_id: user.id, action: "add", person_id: person.id, created },
    "people edited",
  );
  revalidatePath("/people", "layout");
  redirect(`/people/${person.id}`);
}

/** Edits a person's name, notes and how you met. */
export async function editPerson(form: FormData): Promise<void> {
  const { personId, ...fields } = editSchema.parse(Object.fromEntries(form));
  await run("edit", { person_id: personId }, (userId) =>
    updatePerson(getDb().db, userId, personId, fields),
  );
  revalidatePath(`/people/${personId}`);
}

/** Deletes a person card; the records that mention them stay. */
export async function removePerson(form: FormData): Promise<void> {
  const { personId } = removeSchema.parse(Object.fromEntries(form));
  await run("delete", { person_id: personId }, (userId) =>
    deletePerson(getDb().db, userId, personId),
  );
  redirect("/people");
}
