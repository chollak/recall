import { describe, expect, it, vi } from "vitest";
import { createMessageEditor, createMessageSender } from "./telegram-send";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("telegram send", () => {
  it("edits a message with plain text", async () => {
    const fetchImpl = vi.fn(async () => json(200, { ok: true }));
    await createMessageEditor("T", fetchImpl as unknown as typeof fetch)(1, 42, "hi");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.telegram.org/botT/editMessageText");
    expect(JSON.parse(String(init.body))).toEqual({ chat_id: 1, message_id: 42, text: "hi" });
  });

  it("ignores 'message is not modified'", async () => {
    const fetchImpl = vi.fn(async () =>
      json(400, { description: "Bad Request: message is not modified" }),
    );
    await expect(
      createMessageEditor("T", fetchImpl as unknown as typeof fetch)(1, 42, "hi"),
    ).resolves.toBeUndefined();
  });

  it("reports Telegram's error without the token", async () => {
    const fetchImpl = vi.fn(async () => json(403, { description: "Forbidden: bot was blocked" }));
    await expect(
      createMessageSender("SECRET", fetchImpl as unknown as typeof fetch)(1, "hi"),
    ).rejects.toThrow(/^telegram sendMessage failed: Forbidden: bot was blocked$/);
  });

  it("sends inline buttons as callback data", async () => {
    const fetchImpl = vi.fn(async () => json(200, { ok: true }));
    await createMessageSender("T", fetchImpl as unknown as typeof fetch)(1, "hi", [
      [{ text: "OK", data: "rem:done:x" }],
    ]);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).reply_markup).toEqual({
      inline_keyboard: [[{ text: "OK", callback_data: "rem:done:x" }]],
    });
  });
});
