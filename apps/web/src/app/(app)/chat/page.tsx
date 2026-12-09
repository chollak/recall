import { answerQuestion } from "@recall/core/chat";
import { checkAiLimit, limitMessage } from "@recall/core/rate-limit";
import { getAi, getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";

export const metadata = { title: "Чат · Recall" };

/** Splits "text [1] more [2]" into text and citation markers, keyed by character offset. */
function withCitations(answer: string, known: Set<number>) {
  const parts: { at: number; text: string }[] = [];
  let at = 0;
  for (const text of answer.split(/(\[\d+\])/g)) {
    parts.push({ at, text });
    at += text.length;
  }
  return parts.map(({ at: offset, text }) => {
    const n = Number(text.match(/^\[(\d+)\]$/)?.[1]);
    if (!known.has(n)) return <span key={offset}>{text}</span>;
    return (
      <a key={offset} href={`#source-${n}`} className="align-super text-xs text-blue-700">
        [{n}]
      </a>
    );
  });
}

export default async function ChatPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const user = await requireUser();
  const raw = (await searchParams).q;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, 500) ?? "";
  const { db } = getDb();
  const limit = q ? await checkAiLimit(db, user.id, "chat") : null;
  const result = q && limit?.ok ? await answerQuestion({ db, ai: getAi() }, user.id, q) : null;
  const limited = limit && !limit.ok ? limitMessage("chat", limit.retryAfterMinutes) : null;
  const known = new Set(result?.citations.map((c) => c.n));

  return (
    <div className="flex flex-col gap-4">
      <form action="/chat" className="flex gap-2">
        <input
          type="text"
          name="q"
          defaultValue={q}
          placeholder="Спросите свою базу: «что я сохранял про поиск?»"
          aria-label="Вопрос"
          className="flex-1 rounded-lg border border-neutral-300 bg-white px-3 py-2"
        />
        <button type="submit" className="rounded-lg bg-neutral-900 px-4 py-2 text-white">
          Спросить
        </button>
      </form>
      {limited && <p className="rounded-lg bg-amber-50 px-4 py-3 text-amber-900">{limited}</p>}
      {result && (
        <article className="rounded-xl border border-neutral-200 bg-white p-4 [overflow-wrap:anywhere]">
          <p className="whitespace-pre-wrap leading-relaxed">
            {withCitations(result.answer, known)}
          </p>
          {result.citations.length > 0 && (
            <ol className="mt-4 flex flex-col gap-1 border-t border-neutral-100 pt-3 text-sm">
              {result.citations.map((c) => (
                <li key={c.n} id={`source-${c.n}`} className="text-neutral-600">
                  [{c.n}]{" "}
                  <a href={`/items/${c.itemId}`} className="hover:underline">
                    {c.title}
                  </a>
                  {c.url?.startsWith("http") && (
                    <>
                      {" "}
                      <a
                        href={c.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Открыть источник"
                        className="hover:underline"
                      >
                        ↗
                      </a>
                    </>
                  )}
                </li>
              ))}
            </ol>
          )}
        </article>
      )}
    </div>
  );
}
