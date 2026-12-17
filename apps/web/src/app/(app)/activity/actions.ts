"use server";

import { newRequestId } from "@recall/observability";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { undoAction } from "@/server/recall-go";
import { getLogger, getRecallGo } from "@/server/runtime";
import { requireUser } from "@/server/session";

export type UndoState = { ok: boolean; message: string } | null;

const undoForm = z.object({ actionId: z.uuid() });

/** «Отменить» on a change Recall made by itself; the Go program puts things back. */
export async function undoAiAction(_prev: UndoState, form: FormData): Promise<UndoState> {
  const parsed = undoForm.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ok: false, message: "Не понял, что отменить." };
  const user = await requireUser();
  const requestId = newRequestId();
  const log = getLogger().child({ request_id: requestId, user_id: user.id });
  try {
    const res = await undoAction(getRecallGo(), user.id, parsed.data.actionId, requestId);
    log.info({ action_id: parsed.data.actionId, ok: res.ok }, "ai action undo");
    revalidatePath("/", "layout");
    return res.ok
      ? { ok: true, message: `Отменил: ${res.summary}` }
      : { ok: false, message: res.reason };
  } catch (err) {
    log.error({ err, action_id: parsed.data.actionId }, "ai action undo failed");
    return { ok: false, message: "Не получилось отменить. Попробуйте ещё раз через минуту." };
  }
}
