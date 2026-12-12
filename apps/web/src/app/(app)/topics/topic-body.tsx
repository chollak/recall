import Link from "next/link";
import type { ReactNode } from "react";
import { type Block, type Inline, parseMarkdown } from "./markdown";

interface Props {
  body: string;
  /** Lower-case page title → page id, for `[[ ]]` links. */
  pages: Map<string, string>;
}

/** A topic page's Markdown as React elements; nothing is injected as raw HTML. */
export function TopicBody({ body, pages }: Props) {
  return (
    <div className="flex flex-col gap-4 text-[17px] leading-relaxed text-neutral-800">
      {parseMarkdown(body).map((block, i) => (
        // Blocks have no ids; the order is stable for one render.
        // biome-ignore lint/suspicious/noArrayIndexKey: static content
        <BlockView key={i} block={block} pages={pages} />
      ))}
    </div>
  );
}

function BlockView({ block, pages }: { block: Block; pages: Map<string, string> }) {
  const inline = (xs: Inline[]) => renderInline(xs, pages);
  switch (block.kind) {
    case "heading":
      return block.level === 2 ? (
        <h2 className="mt-4 text-xl font-semibold text-neutral-900">{inline(block.text)}</h2>
      ) : (
        <h3 className="mt-2 text-lg font-semibold text-neutral-900">{inline(block.text)}</h3>
      );
    case "paragraph":
      return <p>{inline(block.text)}</p>;
    case "quote":
      return (
        <blockquote className="border-l-2 border-amber-300 pl-3 text-neutral-600">
          {inline(block.text)}
        </blockquote>
      );
    case "list": {
      const items = block.items.map((item, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static content
        <li key={i}>{inline(item)}</li>
      ));
      return block.ordered ? (
        <ol className="flex list-decimal flex-col gap-1.5 pl-6">{items}</ol>
      ) : (
        <ul className="flex list-disc flex-col gap-1.5 pl-6">{items}</ul>
      );
    }
  }
}

function renderInline(xs: Inline[], pages: Map<string, string>): ReactNode[] {
  return xs.map((x, i) => {
    switch (x.kind) {
      case "text":
        return x.text;
      case "bold":
        // biome-ignore lint/suspicious/noArrayIndexKey: static content
        return <strong key={i}>{renderInline(x.children, pages)}</strong>;
      case "link":
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: static content
          <a key={i} href={x.href} rel="noopener noreferrer" target="_blank" className="underline">
            {x.label}
          </a>
        );
      case "page": {
        const id = pages.get(x.title.toLowerCase());
        return id ? (
          <Link
            // biome-ignore lint/suspicious/noArrayIndexKey: static content
            key={i}
            href={`/topics/${id}`}
            className="font-medium text-amber-800 underline decoration-amber-300 underline-offset-2 hover:decoration-amber-600"
          >
            {x.label}
          </Link>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: static content
          <span key={i}>{x.label}</span>
        );
      }
      case "cite":
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: static content
          <sup key={i} className="ml-0.5 text-xs">
            {x.refs.map((ref, j) => (
              <a
                key={ref}
                href={`#src-${ref}`}
                aria-label={`Источник ${ref}`}
                className="text-neutral-500 hover:text-neutral-900"
              >
                {j > 0 ? "," : ""}
                {ref}
              </a>
            ))}
          </sup>
        );
    }
    return null;
  });
}
