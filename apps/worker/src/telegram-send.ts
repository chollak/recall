/** Rows of inline buttons; `data` comes back to the bot as callback data (max 64 bytes). */
export type InlineButtons = { text: string; data: string }[][];
export type SendMessage = (chatId: number, text: string, buttons?: InlineButtons) => Promise<void>;
export type EditMessage = (chatId: number, messageId: number, text: string) => Promise<void>;

async function callTelegram(
  token: string,
  method: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<void> {
  const response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { description?: string } | null;
    const description = body?.description ?? `http ${response.status}`;
    // Re-processing the same record can produce the same text; Telegram rejects that as an error.
    if (description.includes("message is not modified")) return;
    throw new Error(`telegram ${method} failed: ${description}`);
  }
}

/** Plain-text sendMessage; errors carry Telegram's description, never the token-bearing URL. */
export function createMessageSender(token: string, fetchImpl: typeof fetch = fetch): SendMessage {
  return (chatId, text, buttons) =>
    callTelegram(
      token,
      "sendMessage",
      {
        chat_id: chatId,
        text: text.slice(0, 4096),
        ...(buttons && {
          reply_markup: {
            inline_keyboard: buttons.map((row) =>
              row.map((b) => ({ text: b.text, callback_data: b.data })),
            ),
          },
        }),
      },
      fetchImpl,
    );
}

/** Plain-text editMessageText for the bot's own earlier reply. */
export function createMessageEditor(token: string, fetchImpl: typeof fetch = fetch): EditMessage {
  return (chatId, messageId, text) =>
    callTelegram(
      token,
      "editMessageText",
      { chat_id: chatId, message_id: messageId, text: text.slice(0, 4096) },
      fetchImpl,
    );
}
