import {
  countInbox,
  countItemsByPara,
  listItems,
  listRelatedItems,
  listUpcomingReminders,
} from "@recall/db";
import { displayTitle, KIND_DOT, KIND_LABEL, TYPE_LABEL } from "@/server/item-view";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { pickResurfaced, splitReminders } from "@/server/today";
import { updateReminder } from "./reminder-actions";

export const metadata = { title: "Сегодня · Recall" };

const WEEK_MS = 7 * 86_400_000;

const button =
  "rounded-full border border-neutral-300 bg-white px-3 py-1 text-xs text-neutral-700 hover:bg-neutral-100";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium text-neutral-500">{title}</h2>
      {children}
    </section>
  );
}

type Reminder = { id: string; remindAt: Date; itemId: string; title: string | null };

function ReminderRow({
  r,
  timezone,
  overdue,
}: {
  r: Reminder;
  timezone: string;
  overdue: boolean;
}) {
  return (
    <li className="rounded-xl border border-neutral-200 bg-white p-3">
      <a href={`/items/${r.itemId}`} className="font-medium hover:underline">
        {r.title ?? "Запись"}
      </a>
      <p className={`text-xs ${overdue ? "text-red-600" : "text-neutral-500"}`}>
        {overdue ? "просрочено · " : ""}
        {r.remindAt.toLocaleString("ru-RU", {
          timeZone: timezone,
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        })}
      </p>
      <form action={updateReminder} className="mt-2 flex flex-wrap gap-2">
        <input type="hidden" name="reminderId" value={r.id} />
        <input type="hidden" name="remindAt" value={r.remindAt.getTime()} />
        <button type="submit" name="action" value="done" className={button}>
          Готово
        </button>
        <button type="submit" name="action" value="tomorrow" className={button}>
          +1 день
        </button>
        <button type="submit" name="action" value="cancel" className={button}>
          Отменить
        </button>
      </form>
    </li>
  );
}

export default async function TodayPage() {
  const user = await requireUser();
  const { db } = getDb();
  const now = new Date();
  const [counts, inbox, reminders, recent] = await Promise.all([
    countItemsByPara(db, user.id),
    countInbox(db, user.id),
    listUpcomingReminders(db, user.id, 20),
    listItems(db, user.id, { limit: 5, since: new Date(now.getTime() - WEEK_MS) }),
  ]);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (total === 0) {
    return (
      <div className="rounded-xl border border-dashed border-neutral-300 p-8 text-center">
        <h1 className="text-xl font-semibold">Здесь появятся ваши записи</h1>
        <p className="mt-2 text-neutral-600">
          Перешлите боту ссылку, заметку или голосовое, и запись появится в ленте.
        </p>
      </div>
    );
  }
  const { today, later } = splitReminders(reminders, now, user.timezone);
  const related = new Map(
    await Promise.all(
      recent.map(async (i) => [i.id, await listRelatedItems(db, user.id, i.id, 3)] as const),
    ),
  );
  const resurfaced = pickResurfaced(
    recent.map((i) => ({ id: i.id, title: displayTitle(i) })),
    related,
  );
  const heading = now.toLocaleDateString("ru-RU", {
    timeZone: user.timezone,
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold">
        Сегодня, <span className="font-normal text-neutral-500">{heading}</span>
      </h1>

      <Section title="Напоминания">
        {today.length === 0 ? (
          <p className="text-sm text-neutral-500">На сегодня ничего. Можно выдохнуть.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {today.map((r) => (
              <ReminderRow key={r.id} r={r} timezone={user.timezone} overdue={r.remindAt < now} />
            ))}
          </ul>
        )}
        {later.length > 0 && (
          <ul className="flex flex-col gap-1 text-sm text-neutral-600">
            {later.map((r) => (
              <li key={r.id}>
                {r.remindAt.toLocaleString("ru-RU", {
                  timeZone: user.timezone,
                  weekday: "short",
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
                {" · "}
                <a href={`/items/${r.itemId}`} className="hover:underline">
                  {r.title ?? "Запись"}
                </a>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {inbox > 0 && (
        <a
          href="/inbox"
          className="rounded-xl border border-blue-300 bg-blue-50 px-4 py-3 font-medium text-blue-900 hover:bg-blue-100"
        >
          Входящие: {inbox} на проверку →
        </a>
      )}

      {recent.length > 0 && (
        <Section title="Сохранено за неделю">
          <ul className="flex flex-col divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white">
            {recent.map((item) => (
              <li key={item.id} className="flex items-center gap-3 px-3 py-2.5">
                <span
                  aria-hidden
                  className={`size-2 shrink-0 rounded-full ${item.kind ? KIND_DOT[item.kind] : "bg-neutral-300"}`}
                />
                <a
                  href={`/items/${item.id}`}
                  className="min-w-0 flex-1 truncate text-sm hover:underline"
                >
                  {displayTitle(item)}
                </a>
                <span className="shrink-0 text-xs text-neutral-400">
                  {item.kind ? KIND_LABEL[item.kind] : TYPE_LABEL[item.type]}
                </span>
              </li>
            ))}
          </ul>
          <a href="/library" className="self-start text-sm text-neutral-500 hover:text-black">
            Вся библиотека →
          </a>
        </Section>
      )}

      {resurfaced.length > 0 && (
        <Section title="Вспомнить">
          <ul className="flex flex-col gap-2">
            {resurfaced.map((r) => (
              <li key={r.id} className="rounded-xl border border-neutral-200 bg-white p-3">
                <a href={`/items/${r.id}`} className="font-medium hover:underline">
                  {r.title}
                </a>
                <p className="text-xs text-neutral-500">похоже на «{r.because}»</p>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
