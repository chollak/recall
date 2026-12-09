import { type Item, schema } from "@recall/db";
import { KIND_DOT, KIND_LABEL, PARA_LABEL, TYPE_LABEL } from "@/server/item-view";
import { classifyItem, retagItem } from "./edit-actions";

const chip =
  "flex cursor-pointer list-none items-center gap-1.5 rounded-full border border-neutral-300 bg-white px-3 py-1 text-sm text-neutral-700 hover:bg-neutral-100 [&::-webkit-details-marker]:hidden";
const menu =
  "absolute z-10 mt-1 flex min-w-40 flex-col rounded-xl border border-neutral-200 bg-white p-1 shadow-lg";
const option = "rounded-lg px-3 py-1.5 text-left text-sm hover:bg-neutral-100";

/**
 * The AI's decisions about a record (kind, folder, tags) as chips a person can change:
 * a tap opens the choices, a choice saves at once.
 */
export function ItemChips({ item, tags }: { item: Item; tags: string[] }) {
  return (
    <div className="flex flex-wrap items-start gap-2">
      <details className="relative">
        <summary className={chip} aria-label="Тип записи">
          {item.kind && (
            <span aria-hidden className={`size-2 rounded-full ${KIND_DOT[item.kind]}`} />
          )}
          {item.kind ? KIND_LABEL[item.kind] : TYPE_LABEL[item.type]} ▾
        </summary>
        <form action={classifyItem} className={menu}>
          <input type="hidden" name="itemId" value={item.id} />
          {schema.itemKindEnum.enumValues.map((kind) => (
            <button key={kind} type="submit" name="kind" value={kind} className={option}>
              <span
                aria-hidden
                className={`mr-2 inline-block size-2 rounded-full ${KIND_DOT[kind]}`}
              />
              {KIND_LABEL[kind]}
              {kind === item.kind ? " ✓" : ""}
            </button>
          ))}
        </form>
      </details>
      <details className="relative">
        <summary className={chip} aria-label="Папка">
          {PARA_LABEL[item.para]} ▾
        </summary>
        <form action={classifyItem} className={menu}>
          <input type="hidden" name="itemId" value={item.id} />
          {schema.paraEnum.enumValues.map((para) => (
            <button key={para} type="submit" name="para" value={para} className={option}>
              {PARA_LABEL[para]}
              {para === item.para ? " ✓" : ""}
            </button>
          ))}
        </form>
      </details>
      {tags.map((tag) => (
        <a
          key={tag}
          href={`/search?tag=${encodeURIComponent(tag)}`}
          className="rounded-full bg-neutral-100 px-3 py-1 text-sm text-neutral-700 hover:bg-neutral-200"
        >
          #{tag}
        </a>
      ))}
      <details className="relative">
        <summary className={`${chip} text-neutral-500`}>
          {tags.length > 0 ? "Изменить теги" : "+ теги"}
        </summary>
        <form action={retagItem} className={`${menu} w-72 gap-2 p-3`}>
          <input type="hidden" name="itemId" value={item.id} />
          <input
            type="text"
            name="tags"
            defaultValue={tags.join(", ")}
            placeholder="деньги, бот, идеи"
            aria-label="Теги через запятую"
            className="rounded-lg border border-neutral-300 bg-white px-2 py-1 text-sm"
          />
          <button
            type="submit"
            className="self-start rounded-lg bg-neutral-900 px-3 py-1 text-sm text-white"
          >
            Сохранить
          </button>
        </form>
      </details>
    </div>
  );
}
