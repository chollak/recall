import type { ContactAccount, Person } from "@recall/db";
import {
  chooseSelf,
  connectContacts,
  disconnectContacts,
  syncContactsNow,
} from "./contacts-actions";

const NOTICE: Record<string, { text: string; bad?: boolean }> = {
  ok: { text: "Готово, контакты подключены. Первая синхронизация займёт до минуты." },
  queued: { text: "Синхронизация начнётся в течение минуты." },
  off: { text: "Контакты отключены. Люди остались в Recall как обычные карточки." },
  auth: {
    text: "iCloud не принял Apple ID или пароль. Проверьте почту и создайте новый пароль приложения.",
    bad: true,
  },
  failed: { text: "Не удалось связаться с iCloud. Попробуйте ещё раз через минуту.", bad: true },
  invalid: { text: "Проверьте почту Apple ID и пароль приложения.", bad: true },
  nokey: { text: "Сервер не настроен для хранения паролей. Напишите в поддержку.", bad: true },
};

const button =
  "rounded-xl border border-neutral-300 bg-white px-4 py-2.5 text-sm hover:bg-neutral-100 active:scale-[0.98]";
const field =
  "w-full rounded-xl border border-neutral-300 bg-neutral-50 px-3 py-2.5 text-base outline-none focus:border-neutral-500";

export function ContactsSection({
  account,
  notice,
  people,
  selfPersonId,
  timezone,
}: {
  account: ContactAccount | undefined;
  notice: string | undefined;
  people: Pick<Person, "id" | "name" | "source">[];
  selfPersonId: string | null;
  timezone: string;
}) {
  const message = notice ? NOTICE[notice] : undefined;
  return (
    <section
      id="contacts"
      className="flex flex-col gap-3 rounded-2xl border border-neutral-200 bg-white p-4"
    >
      <h2 className="font-medium">Контакты iPhone</h2>
      {message && (
        <p
          className={`rounded-lg px-3 py-2 text-sm ${message.bad ? "bg-red-50 text-red-800" : "bg-green-50 text-green-800"}`}
        >
          {message.text}
        </p>
      )}
      {account ? (
        <>
          <p className="text-sm text-neutral-600">
            Подключено: <b>{account.username}</b>. Раз в день Recall забирает контакты: имена,
            группы («Семья», «Работа»), дни рождения и связанных людей («брат», «сын»).
          </p>
          <p className="text-sm text-neutral-500">
            {account.lastSyncAt
              ? `Последняя синхронизация: ${account.lastSyncAt.toLocaleString("ru-RU", {
                  timeZone: timezone,
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}, контактов: ${account.contactCount}.`
              : "Первая синхронизация вот-вот начнётся."}
          </p>
          {account.lastError && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
              {account.lastError}
            </p>
          )}
          <form action={chooseSelf} className="flex flex-col gap-2 text-sm">
            <label htmlFor="self" className="text-neutral-600">
              Ваша карточка в контактах. Связанные люди на ней станут «кем вам приходятся».
            </label>
            <div className="flex gap-2">
              <select id="self" name="personId" defaultValue={selfPersonId ?? ""} className={field}>
                <option value="">— не выбрана —</option>
                {people
                  .filter((p) => p.source === "icloud")
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
              <button type="submit" className={button}>
                Это я
              </button>
            </div>
          </form>
          <div className="flex flex-wrap gap-2">
            <form action={syncContactsNow}>
              <button type="submit" className={button}>
                Синхронизировать сейчас
              </button>
            </form>
            <form action={disconnectContacts}>
              <button type="submit" className={`${button} text-red-700`}>
                Отключить
              </button>
            </form>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-neutral-600">
            Люди из ваших контактов появятся в Recall сами, с группами, днями рождения и тем, кто
            кому приходится. Recall только читает контакты и ничего в них не меняет.
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-neutral-600">
            <li>
              Откройте{" "}
              <a
                href="https://account.apple.com/account/manage"
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-700 underline"
              >
                account.apple.com
              </a>{" "}
              → «Вход и безопасность» → «Пароли для приложений».
            </li>
            <li>Создайте пароль с названием «Recall» и скопируйте его.</li>
            <li>Вставьте ниже вместе с почтой Apple ID. Пароль хранится зашифрованным.</li>
          </ol>
          <form action={connectContacts} className="flex flex-col gap-2">
            <input
              name="username"
              type="email"
              required
              autoComplete="username"
              placeholder="Почта Apple ID"
              className={field}
            />
            <input
              name="password"
              type="password"
              required
              autoComplete="off"
              placeholder="Пароль приложения: xxxx-xxxx-xxxx-xxxx"
              className={field}
            />
            <button type="submit" className={`${button} self-start`}>
              Подключить
            </button>
          </form>
        </>
      )}
    </section>
  );
}
