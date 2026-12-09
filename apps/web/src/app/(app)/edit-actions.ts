"use server";

import { markReviewed, schema, setItemTags, updateItemClassification } from "@recall/db";
import { newRequestId } from "@recall/observability";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, getLogger } from "@/server/runtime";
import { requireUser } from "@/server/session";

const classifyForm = z.object({
  itemId: z.uuid(),
  kind: z.enum(schema.itemKindEnum.enumValues).optional(),
  para: z.enum(schema.paraEnum.enumValues).optional(),
});

/** A person corrects the AI's kind or PARA folder for one record. */
export async function classifyItem(form: FormData): Promise<void> {
  const { itemId, kind, para } = classifyForm.parse(Object.fromEntries(form));
  const user = await requireUser();
  const ok = await updateItemClassification(getDb().db, user.id, itemId, { kind, para });
  getLogger().info(
    { request_id: newRequestId(), user_id: user.id, item_id: itemId, kind, para, ok },
    "item reclassified",
  );
  revalidatePath("/", "layout");
}

const tagsForm = z.object({ itemId: z.uuid(), tags: z.string().max(1000) });

/** Replaces a record's tags with a comma- or space-separated list the person typed. */
export async function retagItem(form: FormData): Promise<void> {
  const { itemId, tags } = tagsForm.parse(Object.fromEntries(form));
  const user = await requireUser();
  const names = tags.split(/[,\n]/);
  const ok = await setItemTags(getDb().db, user.id, itemId, names);
  getLogger().info(
    { request_id: newRequestId(), user_id: user.id, item_id: itemId, tags: names.length, ok },
    "item retagged",
  );
  revalidatePath("/", "layout");
}

const reviewForm = z.object({ itemId: z.uuid().optional() });

/** «Ок» in the inbox: one record, or every waiting record when no id is sent. */
export async function reviewItem(form: FormData): Promise<void> {
  const { itemId } = reviewForm.parse(Object.fromEntries(form));
  const user = await requireUser();
  const changed = await markReviewed(getDb().db, user.id, itemId);
  getLogger().info(
    { request_id: newRequestId(), user_id: user.id, item_id: itemId, changed },
    "inbox reviewed",
  );
  revalidatePath("/", "layout");
}
