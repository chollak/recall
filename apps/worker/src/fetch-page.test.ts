import { describe, expect, it, vi } from "vitest";
import { createFetchPage, FetchPageError } from "./fetch-page";

const html = (body: string, headers: Record<string, string> = {}) =>
  new Response(body, { headers: { "content-type": "text/html; charset=utf-8", ...headers } });

describe("fetchPage", () => {
  it("returns the HTML of a public page", async () => {
    const fetchImpl = vi.fn(async () => html("<p>привет</p>"));
    await expect(createFetchPage(fetchImpl)("https://x.dev/a")).resolves.toBe("<p>привет</p>");
  });

  it.each([
    "http://localhost:3000/admin",
    "http://127.0.0.1/",
    "http://10.0.0.5/",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data",
    "http://[::1]/",
    "file:///etc/passwd",
  ])("refuses %s without a request", async (url) => {
    const fetchImpl = vi.fn(async () => html(""));
    await expect(createFetchPage(fetchImpl)(url)).rejects.toBeInstanceOf(FetchPageError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects non-HTML, errors and oversized pages", async () => {
    const pdf = vi.fn(
      async () => new Response("%PDF", { headers: { "content-type": "application/pdf" } }),
    );
    await expect(createFetchPage(pdf)("https://x.dev/a.pdf")).rejects.toThrow(/content-type/);
    const notFound = vi.fn(async () => new Response("", { status: 404 }));
    await expect(createFetchPage(notFound)("https://x.dev/404")).rejects.toThrow(/404/);
    const huge = vi.fn(async () => html("x", { "content-length": String(10 * 1024 * 1024) }));
    await expect(createFetchPage(huge)("https://x.dev/big")).rejects.toThrow(/too large/);
  });
});
