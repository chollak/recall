export type SendMessage = (chatId: number, text: string) => Promise<void>;

/** Plain-text sendMessage; errors carry Telegram's description, never the token-bearing URL. */
export function createMessageSender(token: string, fetchImpl: typeof fetch = fetch): SendMessage {
  return async (chatId, text) => {
    const response = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4096) }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { description?: string } | null;
      throw new Error(
        `telegram sendMessage failed: ${body?.description ?? `http ${response.status}`}`,
      );
    }
  };
}
