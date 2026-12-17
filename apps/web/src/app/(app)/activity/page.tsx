import { listAiActions } from "@recall/db";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { Icon } from "../icons";
import { ActionList } from "./action-list";
import { toActionRow } from "./action-view";

export const metadata = { title: "Что ИИ сделал сам · Recall" };

export default async function ActivityPage() {
  const user = await requireUser();
  const actions = await listAiActions(getDb().db, user.id, { limit: 100 });

  return (
    <div className="flex flex-col gap-5">
      <a
        href="/"
        className="flex items-center gap-1.5 self-start text-sm text-neutral-500 hover:text-neutral-900"
      >
        <Icon name="arrowLeft" />
        Сегодня
      </a>
      <div>
        <h1 className="text-2xl font-semibold text-neutral-900">Что ИИ сделал сам</h1>
        <p className="mt-1 text-sm text-neutral-500">
          Ночью Recall переписывает страницы тем и склеивает дубли людей. Всё записано здесь, и
          любое изменение можно отменить.
        </p>
      </div>
      {actions.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-neutral-300 p-6 text-center text-neutral-600">
          Пока ничего. Первые изменения появятся после ночной сборки страниц.
        </p>
      ) : (
        <ActionList actions={actions.map((a) => toActionRow(a, user.timezone))} />
      )}
    </div>
  );
}
