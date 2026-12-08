import { z } from "zod";

export type DownloadVoice = (fileId: string) => Promise<{ data: Uint8Array; filename: string }>;

/** Bot API refuses downloads over 20 MB; that is ~40 minutes of Telegram voice. */
const MAX_BYTES = 20 * 1024 * 1024;

const getFileResponse = z.object({
  ok: z.literal(true),
  result: z.object({ file_path: z.string().min(1), file_size: z.number().optional() }),
});

/**
 * Downloads a voice message by its file_id through the Bot API.
 * Errors never include the request URL, which carries the bot token.
 */
export function createVoiceDownloader(
  token: string,
  fetchImpl: typeof fetch = fetch,
): DownloadVoice {
  const api = `https://api.telegram.org/bot${token}`;
  return async (fileId) => {
    const meta = await fetchImpl(`${api}/getFile?file_id=${encodeURIComponent(fileId)}`, {
      signal: AbortSignal.timeout(15_000),
    });
    const parsed = getFileResponse.safeParse(await meta.json().catch(() => null));
    if (!parsed.success) throw new Error(`telegram getFile failed (http ${meta.status})`);
    const { file_path: path, file_size: size } = parsed.data.result;
    if (size !== undefined && size > MAX_BYTES) throw new Error("voice file too large");
    const file = await fetchImpl(`https://api.telegram.org/file/bot${token}/${path}`, {
      signal: AbortSignal.timeout(60_000),
    });
    if (!file.ok) throw new Error(`telegram file download failed (http ${file.status})`);
    const data = new Uint8Array(await file.arrayBuffer());
    if (data.byteLength > MAX_BYTES) throw new Error("voice file too large");
    return { data, filename: path.split("/").pop() || "voice.ogg" };
  };
}
