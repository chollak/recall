import type { ChatAnswer, Citation } from "@recall/core/chat";
import { Icon } from "./icons";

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
      <a
        key={offset}
        href={`#source-${n}`}
        className="mx-0.5 rounded bg-blue-50 px-1 align-super text-xs font-medium text-blue-700 hover:bg-blue-100"
      >
        {n}
      </a>
    );
  });
}

function Source({ c, numbered }: { c: Citation; numbered: boolean }) {
  return (
    <li
      id={numbered ? `source-${c.n}` : undefined}
      className="scroll-mt-20 rounded-lg p-2 target:bg-blue-50"
    >
      <p className="text-sm">
        {numbered && <span className="mr-1 font-medium text-blue-700">{c.n}</span>}
        <a href={`/items/${c.itemId}`} className="font-medium hover:underline">
          {c.title}
        </a>
        {c.url?.startsWith("http") && (
          <a
            href={c.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Открыть источник"
            className="ml-1 inline-flex align-[-2px] text-neutral-500 hover:text-neutral-900"
          >
            <Icon name="external" className="size-3.5" />
          </a>
        )}
      </p>
      {c.quote && (
        <blockquote className="mt-1 border-l-2 border-neutral-200 pl-3 text-sm leading-relaxed text-neutral-600">
          {c.quote}
        </blockquote>
      )}
    </li>
  );
}

/** An AI answer over the user's base: numbered markers jump to the quoted passage they rest on. */

export function AnswerCard({ result }: { result: ChatAnswer }) {
  const known = new Set(result.citations.map((c) => c.n));
  const related = result.related ?? [];
  return (
    <article className="flex flex-col gap-4 rounded-xl border border-blue-200 bg-white p-4 [overflow-wrap:anywhere]">
      <p className="flex items-center gap-1.5 text-xs font-medium text-blue-700">
        <Icon name="sparkle" className="size-3.5" />
        Ответ по вашей базе
      </p>
      <p className="text-[17px] leading-relaxed whitespace-pre-wrap">
        {withCitations(result.answer, known)}
      </p>
      {result.topics && result.topics.length > 0 && (
        <section>
          <h2 className="mb-1 text-sm font-medium text-neutral-500">Из тем</h2>
          <ul className="flex flex-wrap gap-2">
            {result.topics.map((t) => (
              <li key={t.id}>
                <a
                  href={`/topics/${t.id}`}
                  className="inline-block rounded-full bg-amber-50 px-3 py-1.5 text-sm text-amber-900 hover:bg-amber-100"
                >
                  {t.title}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {result.citations.length > 0 && (
        <section>
          <h2 className="mb-1 text-sm font-medium text-neutral-500">Использовано в ответе</h2>
          <ol className="flex flex-col gap-1">
            {result.citations.map((c) => (
              <Source key={c.n} c={c} numbered />
            ))}
          </ol>
        </section>
      )}
      {related.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-neutral-500">
            Ещё по теме · {related.length}
          </summary>
          <ul className="mt-1 flex flex-col gap-1">
            {related.map((c) => (
              <Source key={c.n} c={c} numbered={false} />
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}
