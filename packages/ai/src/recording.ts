import { costUsd } from "./pricing";
import type { CallContext, CallRecorder } from "./types";

export interface Usage {
  model: string;
  tokensIn: number;
  tokensOut: number;
  /** Audio length for per-minute priced speech-to-text. */
  audioSeconds?: number | undefined;
}

/**
 * Runs `fn`, measures latency and reports usage to `recorder`.
 * A failing recorder is reported to `onRecordError` and never fails the AI call itself.
 */
export async function recorded<T>(
  context: CallContext,
  recorder: CallRecorder | undefined,
  onRecordError: (error: unknown) => void,
  fn: () => Promise<{ result: T; usage: Usage }>,
): Promise<T> {
  const started = performance.now();
  const { result, usage } = await fn();
  if (recorder) {
    try {
      await recorder({
        userId: context.userId ?? null,
        purpose: context.purpose,
        model: usage.model,
        tokensIn: usage.tokensIn,
        tokensOut: usage.tokensOut,
        costUsd: costUsd(usage.model, usage.tokensIn, usage.tokensOut, usage.audioSeconds),
        latencyMs: Math.round(performance.now() - started),
      });
    } catch (error) {
      onRecordError(error);
    }
  }
  return result;
}
