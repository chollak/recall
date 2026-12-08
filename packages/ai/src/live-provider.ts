import OpenAI, { toFile } from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import type { z } from "zod";
import { AiOutputError, AiRefusalError } from "./errors";
import { recorded } from "./recording";
import {
  type AiProvider,
  type AudioInput,
  type CallContext,
  type CallRecorder,
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL,
  type GenerateObjectRequest,
  type GenerateRequest,
  type ModelTier,
  TEXT_MODELS,
  TRANSCRIPTION_MODEL,
} from "./types";

/** Reasoning effort per tier: tagging is simple work, answers over the base need more thought. */
const EFFORT: Record<ModelTier, "low" | "medium"> = { fast: "low", smart: "medium" };

export interface LiveProviderOptions {
  openai: OpenAI;
  recorder?: CallRecorder;
  onRecordError?: (error: unknown) => void;
}

/** Shape of a Responses API result that the provider reads. */
interface ResponseLike {
  model: string;
  status?: string | null;
  incomplete_details?: { reason?: string | null } | null;
  output: { type: string; content?: { type: string; refusal?: string }[] }[];
  output_text: string;
  usage?: { input_tokens: number; output_tokens: number } | null;
}

/** OpenAI for everything: text and structured output (Responses API), embeddings, speech-to-text. */
export class LiveAiProvider implements AiProvider {
  readonly #openai: OpenAI;
  readonly #recorder: CallRecorder | undefined;
  readonly #onRecordError: (error: unknown) => void;

  constructor(options: LiveProviderOptions) {
    this.#openai = options.openai;
    this.#recorder = options.recorder;
    this.#onRecordError = options.onRecordError ?? (() => {});
  }

  generateText(request: GenerateRequest): Promise<string> {
    return recorded(request, this.#recorder, this.#onRecordError, async () => {
      const response: ResponseLike = await this.#openai.responses.create(this.#params(request));
      assertComplete(response);
      return { result: response.output_text, usage: usageOf(response) };
    });
  }

  generateObject<S extends z.ZodType>(request: GenerateObjectRequest<S>): Promise<z.infer<S>> {
    return recorded(request, this.#recorder, this.#onRecordError, async () => {
      const response = await this.#openai.responses.parse({
        ...this.#params(request),
        text: { format: zodTextFormat(request.schema, "output") },
      });
      assertComplete(response);
      if (response.output_parsed == null) throw new AiOutputError("No structured output");
      return { result: response.output_parsed as z.infer<S>, usage: usageOf(response) };
    });
  }

  embed(texts: string[], context: CallContext): Promise<number[][]> {
    if (texts.length === 0) return Promise.resolve([]);
    return recorded(context, this.#recorder, this.#onRecordError, async () => {
      const response = await this.#openai.embeddings.create({
        model: EMBEDDING_MODEL,
        input: texts,
        dimensions: EMBEDDING_DIMENSIONS,
      });
      const vectors = [...response.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
      return {
        result: vectors,
        usage: { model: EMBEDDING_MODEL, tokensIn: response.usage.prompt_tokens, tokensOut: 0 },
      };
    });
  }

  transcribe(audio: AudioInput, context: CallContext): Promise<string> {
    return recorded(context, this.#recorder, this.#onRecordError, async () => {
      const file = await toFile(audio.data, audio.filename, { type: audio.mimeType });
      const response = await this.#openai.audio.transcriptions.create({
        model: TRANSCRIPTION_MODEL,
        file,
      });
      // Per-minute pricing; cost tracking for speech-to-text lands with the voice task (T7).
      return {
        result: response.text,
        usage: { model: TRANSCRIPTION_MODEL, tokensIn: 0, tokensOut: 0 },
      };
    });
  }

  #params(request: GenerateRequest) {
    return {
      model: TEXT_MODELS[request.tier],
      instructions: request.system,
      input: request.prompt,
      max_output_tokens: request.maxTokens ?? 16_000,
      reasoning: { effort: EFFORT[request.tier] },
      // Nothing is kept on OpenAI's side: every call is self-contained.
      store: false,
    };
  }
}

function assertComplete(response: ResponseLike): void {
  for (const item of response.output) {
    const refusal = item.content?.find((c) => c.type === "refusal");
    if (refusal) throw new AiRefusalError(null, refusal.refusal ?? undefined);
  }
  if (response.status === "incomplete") {
    const reason = response.incomplete_details?.reason ?? "unknown";
    if (reason === "content_filter") throw new AiRefusalError("content_filter");
    throw new AiOutputError(`Response incomplete (reason=${reason})`);
  }
}

function usageOf(response: ResponseLike) {
  return {
    model: response.model,
    tokensIn: response.usage?.input_tokens ?? 0,
    tokensOut: response.usage?.output_tokens ?? 0,
  };
}

/** Builds the live provider from the env key. Apps call this once at startup. */
export function createLiveAiProvider(options: {
  openaiApiKey: string;
  recorder?: CallRecorder;
  onRecordError?: (error: unknown) => void;
}): LiveAiProvider {
  return new LiveAiProvider({
    openai: new OpenAI({ apiKey: options.openaiApiKey }),
    ...(options.recorder ? { recorder: options.recorder } : {}),
    ...(options.onRecordError ? { onRecordError: options.onRecordError } : {}),
  });
}
