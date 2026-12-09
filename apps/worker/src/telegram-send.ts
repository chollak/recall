/** Rows of inline buttons; `data` comes back to the bot as callback data (max 64 bytes). */
export type InlineButtons = { text: string; data: string }[][];
/** Resolves to the sent message's id when Telegram reports it. */
export type SendMessage = (
  chatId: number,
  text: string,
  buttons?: InlineButtons,
) => Promise<number | undefined>;
export type EditMessage = (chatId: number, messageId: number, text: string) => Promise<void>;

async function callTelegram(
  token: string,
  method: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<unknown> {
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
    if (description.includes("message is not modified")) return undefined;
    throw new Error(`telegram ${method} failed: ${description}`);
  }
  const body = (await response.json().catch(() => null)) as { result?: unknown } | null;
  return body?.result;
}

/** Plain-text sendMessage; errors carry Telegram's description, never the token-bearing URL. */
export function createMessageSender(token: string, fetchImpl: typeof fetch = fetch): SendMessage {
  return async (chatId, text, buttons) => {
    const result = await callTelegram(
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
    const id = (result as { message_id?: unknown } | undefined)?.message_id;
    return typeof id === "number" ? id : undefined;
  };
}

/** Plain-text editMessageText for the bot's own earlier reply. */
export function createMessageEditor(token: string, fetchImpl: typeof fetch = fetch): EditMessage {
  return async (chatId, messageId, text) => {
    await callTelegram(
      token,
      "editMessageText",
      { chat_id: chatId, message_id: messageId, text: text.slice(0, 4096) },
      fetchImpl,
    );
  };
}
