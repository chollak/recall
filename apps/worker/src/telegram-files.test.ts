import { describe, expect, it, vi } from "vitest";
import { createVoiceDownloader } from "./telegram-files";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("createVoiceDownloader", () => {
  it("resolves the file path, then downloads the bytes", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      String(url).includes("/getFile")
        ? json({ ok: true, result: { file_path: "voice/file_7.oga", file_size: 3 } })
        : new Response(new Uint8Array([1, 2, 3])),
    );
    const download = createVoiceDownloader("123:secret", fetchImpl);
    await expect(download("abc")).resolves.toEqual({
      data: new Uint8Array([1, 2, 3]),
      filename: "file_7.oga",
    });
    expect(String(fetchImpl.mock.calls[1]?.[0])).toBe(
      "https://api.telegram.org/file/bot123:secret/voice/file_7.oga",
    );
  });

  it("never leaks the token in errors", async () => {
    const download = createVoiceDownloader(
      "123:secret",
      vi.fn(async () => json({ ok: false, description: "file not found" }, 400)),
    );
    const error = await download("abc").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain("secret");
  });

  it("refuses files over the Bot API limit before downloading", async () => {
    const fetchImpl = vi.fn(async () =>
      json({ ok: true, result: { file_path: "v.oga", file_size: 30 * 1024 * 1024 } }),
    );
    await expect(createVoiceDownloader("t", fetchImpl)("abc")).rejects.toThrow(/too large/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
