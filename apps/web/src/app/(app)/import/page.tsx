import { MAX_IMPORT_ITEMS } from "@recall/core/import";
import { getContactAccount, listPeople, PROFILE_MAX_CHARS } from "@recall/db";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { Icon } from "../icons";
import { saveBriefSettings } from "./brief-actions";
import { ContactsSection } from "./contacts-section";
import { wipeData } from "./data-actions";
import { addDemo, removeDemo } from "./demo-actions";
import { saveProfile } from "./profile-actions";
import { WIPE_WORD } from "./wipe-word";

export const metadata = { title: "Настройки · Recall" };

const ERRORS: Record<string, string> = {
  empty: "Выберите файл.",
  size: "Файл больше 20 МБ.",
  format: "Не узнали формат. Нужен HTML закладок браузера или result.json из Telegram Desktop.",
  nothing: "В файле не нашлось ни ссылок, ни сообщений.",
};

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function ImportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const params = await searchParams;
  const error = ERRORS[first(params.error) ?? ""];
  const created = Number(first(params.created));
  const skipped = Number(first(params.skipped) ?? 0);
  const demo = first(params.demo);
  const wipe = first(params.wipe);
  const { db } = getDb();
  const [account, people] = await Promise.all([
    getContactAccount(db, user.id),
    listPeople(db, user.id),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold text-neutral-900">Настройки</h1>
      <ContactsSection
        account={account}
        notice={first(params.contacts)}
        people={people}
        selfPersonId={user.selfPersonId}
        timezone={user.timezone}
      />
      <section className="flex flex-col gap-3 rounded-2xl border border-neutral-200 bg-white p-4">
        <h2 className="font-medium">Утренняя подборка в Telegram</h2>
        <p className="text-sm text-neutral-600">
          Каждое утро бот присылает 1–3 ваши старые мысли, которые пора вспомнить, и вопрос к ним.
          Если вспоминать нечего, бот промолчит.
        </p>
        <form action={saveBriefSettings} className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              name="enabled"
              defaultChecked={user.briefEnabled}
              className="size-5 accent-neutral-900"
            />
            Присылать
          </label>
          <label className="flex items-center gap-2">
            в
            <select
              name="hour"
              defaultValue={user.briefHour}
              className="rounded-lg border border-neutral-300 bg-white px-2 py-1.5"
            >
              {[5, 6, 7, 8, 9, 10, 11, 12].map((h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, "0")}:00
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            className="rounded-xl border border-neutral-300 px-4 py-2 transition-colors hover:bg-neutral-100"
          >
            Сохранить
          </button>
        </form>
      </section>
      <section className="flex flex-col gap-3 rounded-2xl border border-neutral-200 bg-white p-4">
        <h2 className="font-medium">Что Recall знает о вас</h2>
        <p className="text-sm text-neutral-600">
          Короткий профиль: ваши проекты, цели и близкие люди. Recall подставляет его в ответы и
          разбор записей и раз в неделю дополняет по вашим заметкам. Исправьте, если что-то не так;
          пустое поле стирает профиль.
        </p>
        <form action={saveProfile} className="flex flex-col gap-3 text-sm">
          <label className="sr-only" htmlFor="profile">
            Профиль
          </label>
          <textarea
            id="profile"
            name="profile"
            rows={8}
            maxLength={PROFILE_MAX_CHARS}
            defaultValue={user.profile ?? ""}
            placeholder="Пока пусто. Появится после нескольких ваших заметок, или напишите сами: «Проекты и работа: …», «Близкие люди: …»."
            className="w-full rounded-xl border border-neutral-300 bg-white p-3 leading-relaxed"
          />
          <button
            type="submit"
            className="self-start rounded-xl border border-neutral-300 px-4 py-2 transition-colors hover:bg-neutral-100"
          >
            Сохранить
          </button>
        </form>
      </section>
      <section className="flex flex-col gap-3 rounded-2xl border border-neutral-200 bg-white p-4">
        <h2 className="font-medium">Импорт закладок и Избранного</h2>
        <div className="flex flex-col gap-2 text-sm text-neutral-600">
          <p>
            <b>Закладки браузера.</b> Chrome: Закладки → Диспетчер закладок → ⋮ → Экспорт. Safari:
            Файл → Экспорт → Закладки. Получится HTML-файл.
          </p>
          <p>
            <b>Избранное Telegram.</b> Telegram Desktop → Избранное → ⋮ → Экспорт истории чата,
            формат JSON. Загрузите файл result.json.
          </p>
          <p>
            За раз до {MAX_IMPORT_ITEMS} записей. Ссылки, которые уже есть в базе, пропускаем. ИИ
            разберёт всё в фоне, это займёт несколько минут.
          </p>
        </div>
        {error ? (
          <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
        ) : null}
        {Number.isFinite(created) ? (
          <p className="rounded-lg bg-green-50 px-4 py-3 text-sm text-green-800">
            Добавлено: {created}. Уже было: {skipped}. Новые записи появятся в ленте по мере
            разбора.
          </p>
        ) : null}
        <form
          action="/api/import"
          method="post"
          encType="multipart/form-data"
          className="flex flex-wrap items-center gap-3"
        >
          <input
            type="file"
            name="file"
            accept=".html,.htm,.json"
            required
            aria-label="Файл для импорта"
            className="min-w-0 flex-1 text-sm file:mr-3 file:rounded-lg file:border file:border-neutral-300 file:bg-white file:px-3 file:py-2 file:text-sm file:text-neutral-700"
          />
          <button
            type="submit"
            className="flex items-center gap-2 rounded-xl bg-neutral-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-800"
          >
            <Icon name="upload" />
            Загрузить
          </button>
        </form>
      </section>
      <section className="flex flex-col gap-2 border-t border-neutral-200 pt-6 text-sm">
        <h2 className="font-medium">Демо-данные</h2>
        <p className="text-neutral-600">
          Примерные записи, люди и напоминания с тегом «демо», чтобы посмотреть, как всё работает.
          Удаление стирает только их, ваши записи остаются.
        </p>
        {demo === "added" || demo === "removed" ? (
          <p className="rounded-lg bg-green-50 px-4 py-3 text-green-800">
            {demo === "added" ? "Демо-данные добавлены." : "Демо-данные удалены."}
          </p>
        ) : null}
        <div className="flex gap-3">
          <form action={addDemo}>
            <button
              type="submit"
              className="rounded-xl border border-neutral-300 px-4 py-2 transition-colors hover:bg-neutral-100"
            >
              Добавить демо
            </button>
          </form>
          <form action={removeDemo}>
            <button
              type="submit"
              className="rounded-xl border border-neutral-300 px-4 py-2 transition-colors hover:bg-neutral-100"
            >
              Удалить демо
            </button>
          </form>
        </div>
      </section>
      <section className="flex flex-col gap-2 border-t border-neutral-200 pt-6 text-sm">
        <h2 className="font-medium">Ваши данные</h2>
        <p className="text-neutral-600">
          Выгрузка: все записи с тегами, люди, связи и напоминания одним JSON-файлом.
        </p>
        <a
          href="/api/export"
          className="self-start rounded-xl border border-neutral-300 px-4 py-2 transition-colors hover:bg-neutral-100"
        >
          Скачать всё (JSON)
        </a>
        {wipe === "done" && (
          <p className="rounded-lg bg-green-50 px-4 py-3 text-green-800">Все данные удалены.</p>
        )}
        {wipe === "confirm" && (
          <p className="rounded-lg bg-red-50 px-4 py-3 text-red-800">
            Чтобы удалить, впишите слово «{WIPE_WORD}».
          </p>
        )}
        <details>
          <summary className="cursor-pointer text-red-600">Удалить все данные</summary>
          <form action={wipeData} className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-neutral-600">
              Удалятся все записи, люди и напоминания, без возврата. Аккаунт и бот останутся.
              Впишите «{WIPE_WORD}»:
            </span>
            <input
              name="confirm"
              required
              autoComplete="off"
              aria-label="Подтверждение"
              className="rounded-lg border border-neutral-300 bg-white px-3 py-2"
            />
            <button type="submit" className="rounded-lg bg-red-600 px-4 py-2 text-white">
              Удалить всё
            </button>
          </form>
        </details>
      </section>
      <form
        action="/api/auth/logout"
        method="post"
        className="flex items-center justify-between gap-3 border-t border-neutral-200 pt-6 text-sm"
      >
        <span className="text-neutral-600">
          Вы вошли как {user.displayName ?? "пользователь Telegram"}
        </span>
        <button
          type="submit"
          className="flex items-center gap-2 rounded-lg border border-neutral-300 px-4 py-2 text-neutral-700 hover:bg-neutral-100"
        >
          <Icon name="logout" />
          Выйти
        </button>
      </form>
    </div>
  );
}
