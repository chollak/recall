import {
  countItemsByPara,
  countThoughts,
  listAiActions,
  listItems,
  listThoughts,
  listUpcomingReminders,
  pickThoughtsToResurface,
} from "@recall/db";
import { displayTitle, KIND_DOT, KIND_LABEL, TYPE_LABEL } from "@/server/item-view";
import { plural } from "@/server/plural";
import { getBotUsername, getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { splitReminders } from "@/server/today";
import { ActionList } from "./activity/action-list";
import { toActionRow } from "./activity/action-view";
import { ReviewCard } from "./ideas/review-card";
import { ThoughtCard } from "./ideas/thought-card";
import { hostOf } from "./ideas/thought-view";
import { updateReminder } from "./reminder-actions";

export const metadata = { title: "Сегодня · Recall" };

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
/** How far back the home page reports what AI changed by itself. */
const REPORT_MS = 3 * DAY_MS;

const button =
  "min-h-9 rounded-full border border-neutral-300 bg-white px-3.5 text-sm text-neutral-700 transition-colors hover:bg-neutral-100";

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold text-neutral-900">{title}</h2>
        {hint && <p className="text-sm text-neutral-500">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/** How many proposed thoughts the home page shows at once; the rest wait their turn. */
const REVIEW_BATCH = 5;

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
  const [counts, thoughtCounts, proposed, resurfaced, reminders, recent, actions] =
    await Promise.all([
      countItemsByPara(db, user.id),
      countThoughts(db, user.id),
      listThoughts(db, user.id, { status: "proposed", limit: REVIEW_BATCH }),
      pickThoughtsToResurface(db, user.id, { now, limit: 3 }),
      listUpcomingReminders(db, user.id, 20),
      listItems(db, user.id, { limit: 5, since: new Date(now.getTime() - WEEK_MS) }),
      listAiActions(db, user.id, { limit: 6, since: new Date(now.getTime() - REPORT_MS) }),
    ]);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const heading = now.toLocaleDateString("ru-RU", {
    timeZone: user.timezone,
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  if (total === 0) return <Welcome bot={getBotUsername()} />;
  const { today, later } = splitReminders(reminders, now, user.timezone);
  const waiting = thoughtCounts.proposed;

  return (
    <div className="flex flex-col gap-8">
      <header>
        <p className="text-sm text-neutral-500 first-letter:uppercase">{heading}</p>
        <h1 className="mt-0.5 text-2xl font-semibold text-neutral-900">
          {waiting > 0
            ? `${waiting} ${plural(waiting, ["новая мысль", "новые мысли", "новых мыслей"])} для вас`
            : "Всё разобрано"}
        </h1>
      </header>

      {proposed.length > 0 && (
        <Section
          title="Новые мысли"
          hint="Возьмите то, что откликается. Остальное — мимо, без сожалений."
        >
          <ul className="flex flex-col gap-3">
            {proposed.map((t) => (
              <ReviewCard
                key={t.id}
                thought={{
                  id: t.id,
                  title: t.title,
                  body: t.body,
                  quote: t.quote,
                  itemId: t.itemId,
                  sourceTitle: t.source.title,
                  sourceHost: hostOf(t.source.url),
                }}
              />
            ))}
          </ul>
          {waiting > proposed.length && (
            <a href="/" className="self-start text-sm text-neutral-500 hover:text-neutral-900">
              Показать следующие ({waiting - proposed.length})
            </a>
          )}
        </Section>
      )}

      {resurfaced.length > 0 && (
        <Section title="Вспомнить" hint="Мысли, которые пора освежить, пока они не забылись.">
          <ul className="flex flex-col gap-3">
            {resurfaced.map((t) => (
              <ThoughtCard key={t.id} thought={t} timezone={user.timezone} />
            ))}
          </ul>
        </Section>
      )}

      {actions.length > 0 && (
        <Section
          title="Что ИИ сделал сам"
          hint="Пока вы спали, Recall навёл порядок. Если что-то не так — отмените."
        >
          <ActionList actions={actions.map((a) => toActionRow(a, user.timezone))} />
          <a
            href="/activity"
            className="self-start text-sm text-neutral-500 hover:text-neutral-900"
          >
            Все изменения →
          </a>
        </Section>
      )}

      {proposed.length === 0 && resurfaced.length === 0 && (
        <p className="rounded-2xl border border-dashed border-neutral-300 p-6 text-center text-neutral-600">
          Новых мыслей нет. Пришлите боту статью, видео или голосовое — через минуту здесь появятся
          мысли из них.
        </p>
      )}

      {(today.length > 0 || later.length > 0) && (
        <Section title="Напоминания">
          {today.length > 0 && (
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
      )}

      {recent.length > 0 && (
        <Section title="Сохранено за неделю">
          <ul className="flex flex-col divide-y divide-neutral-100 rounded-2xl border border-neutral-200 bg-white">
            {recent.map((item) => (
              <li key={item.id} className="flex items-center gap-3 px-4 py-3">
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
            Все записи →
          </a>
        </Section>
      )}
    </div>
  );
}

/** First visit: what the product does, in three steps, with the bot one tap away. */
function Welcome({ bot }: { bot: string }) {
  const steps = [
    [
      "Пришлите что угодно",
      "Статью, видео, пост из канала, заметку или голосовое — боту в Telegram.",
    ],
    [
      "Получите суть",
      "Через минуту бот пришлёт 1–3 главные мысли. «Беру», «Мимо» или своё мнение.",
    ],
    [
      "Вспоминайте вовремя",
      "Каждое утро Recall вернёт мысли, к которым пора вернуться, и свяжет новое со старым.",
    ],
  ] as const;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-neutral-900">Добро пожаловать в Recall</h1>
        <p className="mt-2 text-neutral-600">
          Второй мозг, который сам выжимает суть из прочитанного и возвращает её, когда нужно.
        </p>
      </div>
      <ol className="flex flex-col gap-3">
        {steps.map(([title, text], i) => (
          <li key={title} className="flex gap-4 rounded-2xl border border-neutral-200 bg-white p-4">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-100 font-semibold text-amber-900">
              {i + 1}
            </span>
            <div>
              <p className="font-medium text-neutral-900">{title}</p>
              <p className="text-sm text-neutral-600">{text}</p>
            </div>
          </li>
        ))}
      </ol>
      <a
        href={`https://t.me/${bot}`}
        className="rounded-xl bg-neutral-900 px-5 py-3 text-center font-medium text-white transition-transform active:scale-[0.98]"
      >
        Открыть бота в Telegram
      </a>
    </div>
  );
}
