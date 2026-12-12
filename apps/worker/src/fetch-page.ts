import { isIP } from "node:net";

export class FetchPageError extends Error {
  override name = "FetchPageError";
}

export type FetchPage = (url: string) => Promise<string>;

const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 10_000;

/** Literal private, loopback and link-local addresses; the worker must not probe its own network. */
function isPrivateHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal"))
    return true;
  const version = isIP(host);
  if (version === 4) {
    const [a = 0, b = 0] = host.split(".").map(Number);
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  if (version === 6)
    return (
      host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")
    );
  return false;
}

/** Fetches an HTML page or a text/Markdown file with a timeout and a size cap. */
export function createFetchPage(fetchImpl: typeof fetch = fetch): FetchPage {
  return async (url) => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new FetchPageError(`invalid url: ${url}`);
    }
    if (!["http:", "https:"].includes(parsed.protocol) || isPrivateHost(parsed.hostname)) {
      throw new FetchPageError(`refused url: ${parsed.origin}`);
    }
    const response = await fetchImpl(parsed, {
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        "user-agent": "RecallBot/0.1 (+personal knowledge base)",
        accept: "text/html, text/markdown, text/plain;q=0.9",
      },
    });
    if (!response.ok) throw new FetchPageError(`http ${response.status}`);
    const type = response.headers.get("content-type") ?? "";
    if (!/text\/html|application\/xhtml|text\/plain|text\/markdown/.test(type)) {
      throw new FetchPageError(`unsupported content-type: ${type || "none"}`);
    }
    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > MAX_BYTES) throw new FetchPageError("page too large");
    const body = await response.arrayBuffer();
    if (body.byteLength > MAX_BYTES) throw new FetchPageError("page too large");
    return new TextDecoder().decode(body);
  };
}
