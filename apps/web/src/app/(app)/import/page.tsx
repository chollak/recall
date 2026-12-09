import { MAX_IMPORT_ITEMS } from "@recall/core/import";
import { requireUser } from "@/server/session";
import { addDemo, removeDemo } from "./demo-actions";

export const metadata = { title: "Импорт · Recall" };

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
  await requireUser();
  const params = await searchParams;
  const error = ERRORS[first(params.error) ?? ""];
  const created = Number(first(params.created));
  const skipped = Number(first(params.skipped) ?? 0);
  const demo = first(params.demo);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold">Импорт</h1>
      <div className="flex flex-col gap-2 text-sm text-neutral-600">
        <p>
          <b>Закладки браузера.</b> Chrome: Закладки → Диспетчер закладок → ⋮ → Экспорт. Safari:
          Файл → Экспорт → Закладки. Получится HTML-файл.
        </p>
        <p>
          <b>Избранное Telegram.</b> Telegram Desktop → Избранное → ⋮ → Экспорт истории чата, формат
          JSON. Загрузите файл result.json.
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
          Добавлено: {created}. Уже было: {skipped}. Новые записи появятся в ленте по мере разбора.
        </p>
      ) : null}
      <form
        action="/api/import"
        method="post"
        encType="multipart/form-data"
        className="flex items-center gap-3"
      >
        <input
          type="file"
          name="file"
          accept=".html,.htm,.json"
          required
          aria-label="Файл для импорта"
          className="flex-1 text-sm"
        />
        <button type="submit" className="rounded-lg bg-neutral-900 px-4 py-2 text-white">
          Загрузить
        </button>
      </form>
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
            <button type="submit" className="rounded-lg border border-neutral-300 px-4 py-2">
              Добавить демо
            </button>
          </form>
          <form action={removeDemo}>
            <button type="submit" className="rounded-lg border border-neutral-300 px-4 py-2">
              Удалить демо
            </button>
          </form>
        </div>
      </section>
    </div>
  );
}
