"use server";

import { decideThought, editThought, setThoughtTake } from "@recall/db";
import { newRequestId } from "@recall/observability";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, getLogger } from "@/server/runtime";
import { requireUser } from "@/server/session";

const decideForm = z.object({
  thoughtId: z.uuid(),
  decision: z.enum(["kept", "dismissed"]),
});
const takeForm = z.object({ thoughtId: z.uuid(), take: z.string().max(4000) });
const editForm = z.object({
  thoughtId: z.uuid(),
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(2000),
});

function log(fields: Record<string, unknown>, message: string) {
  getLogger().info({ request_id: newRequestId(), ...fields }, message);
}

/** «Беру» / «Мимо» on a proposed thought. */
export async function decide(form: FormData): Promise<void> {
  const { thoughtId, decision } = decideForm.parse(Object.fromEntries(form));
  const user = await requireUser();
  const ok = Boolean(await decideThought(getDb().db, user.id, thoughtId, decision));
  log({ user_id: user.id, thought_id: thoughtId, decision, ok }, "thought decided");
  revalidatePath("/", "layout");
}

/** The person's own opinion; saving one keeps the thought. */
export async function saveTake(form: FormData): Promise<void> {
  const { thoughtId, take } = takeForm.parse(Object.fromEntries(form));
  const user = await requireUser();
  const ok = Boolean(await setThoughtTake(getDb().db, user.id, thoughtId, take));
  log({ user_id: user.id, thought_id: thoughtId, chars: take.length, ok }, "thought take saved");
  revalidatePath("/", "layout");
}

/** Corrects the wording AI chose. */
export async function rewordThought(form: FormData): Promise<void> {
  const input = editForm.parse(Object.fromEntries(form));
  const user = await requireUser();
  const ok = await editThought(getDb().db, user.id, input.thoughtId, input);
  log({ user_id: user.id, thought_id: input.thoughtId, ok }, "thought edited");
  revalidatePath("/", "layout");
}
