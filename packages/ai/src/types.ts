import type { z } from "zod";

/** `fast` tags and summarises every item; `smart` answers questions over the base. */
export type ModelTier = "fast" | "smart";

/** OpenAI text models per tier. Prices are in pricing.ts. */
export const TEXT_MODELS = {
  fast: "gpt-6-luna",
  smart: "gpt-6.2-sol",
} as const satisfies Record<ModelTier, string>;

export const EMBEDDING_MODEL = "text-embedding-3-small";
/** Must match EMBEDDING_DIMENSIONS in @recall/db (vector column size). */
export const EMBEDDING_DIMENSIONS = 1536;
export const TRANSCRIPTION_MODEL = "gpt-4o-mini-transcribe";

/** Who the call is for and why; lands in the ai_calls table. */
export interface CallContext {
  purpose: string;
  userId?: string | null | undefined;
}

export interface AiCallRecord {
  userId: string | null;
  purpose: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  latencyMs: number;
}

/** Persists one AI call. Wired to the ai_calls table by the app; failures never break the call. */
export type CallRecorder = (record: AiCallRecord) => void | Promise<void>;

export interface GenerateRequest extends CallContext {
  tier: ModelTier;
  system: string;
  prompt: string;
  maxTokens?: number | undefined;
}

export interface GenerateObjectRequest<S extends z.ZodType> extends GenerateRequest {
  schema: S;
}

export interface AudioInput {
  data: Uint8Array;
  filename: string;
  mimeType: string;
  /** Length in seconds, for cost; Telegram reports it with every voice message. */
  durationSec?: number | undefined;
}

export interface AiProvider {
  generateText(request: GenerateRequest): Promise<string>;
  /** Returns output already validated against `schema`; throws AiOutputError otherwise. */
  generateObject<S extends z.ZodType>(request: GenerateObjectRequest<S>): Promise<z.infer<S>>;
  embed(texts: string[], context: CallContext): Promise<number[][]>;
  transcribe(audio: AudioInput, context: CallContext): Promise<string>;
}
