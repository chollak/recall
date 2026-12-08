import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import OpenAI, { toFile } from "openai";
import type { z } from "zod";
import { AiOutputError, AiRefusalError } from "./errors";
import { recorded } from "./recording";
import {
  type AiProvider,
  type AudioInput,
  type CallContext,
  type CallRecorder,
  CLAUDE_MODELS,
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL,
  type GenerateObjectRequest,
  type GenerateRequest,
  type ModelTier,
  TRANSCRIPTION_MODEL,
} from "./types";

const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** Effort per tier: tagging is simple work, answers over the base need more thought. */
const EFFORT: Record<ModelTier, "low" | "medium"> = { fast: "low", smart: "medium" };

export interface LiveProviderOptions {
  anthropic: Anthropic;
  openai: OpenAI;
  recorder?: CallRecorder;
  onRecordError?: (error: unknown) => void;
}

/** Claude for text, OpenAI for embeddings and speech-to-text. */
export class LiveAiProvider implements AiProvider {
  readonly #anthropic: Anthropic;
  readonly #openai: OpenAI;
  readonly #recorder: CallRecorder | undefined;
  readonly #onRecordError: (error: unknown) => void;

  constructor(options: LiveProviderOptions) {
    this.#anthropic = options.anthropic;
    this.#openai = options.openai;
    this.#recorder = options.recorder;
    this.#onRecordError = options.onRecordError ?? (() => {});
  }

  generateText(request: GenerateRequest): Promise<string> {
    return recorded(request, this.#recorder, this.#onRecordError, async () => {
      const message = await this.#anthropic.beta.messages.create(this.#params(request));
      assertNotRefused(message);
      const text = message.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("");
      return { result: text, usage: usageOf(message) };
    });
  }

  generateObject<S extends z.ZodType>(request: GenerateObjectRequest<S>): Promise<z.infer<S>> {
    return recorded(request, this.#recorder, this.#onRecordError, async () => {
      const base = this.#params(request);
      const message = await this.#anthropic.beta.messages.parse({
        ...base,
        output_config: { ...base.output_config, format: betaZodOutputFormat(request.schema) },
      });
      assertNotRefused(message);
      if (message.stop_reason === "max_tokens" || message.parsed_output == null) {
        throw new AiOutputError(`No valid structured output (stop_reason=${message.stop_reason})`);
      }
      return { result: message.parsed_output as z.infer<S>, usage: usageOf(message) };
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
    const smart = request.tier === "smart";
    return {
      model: CLAUDE_MODELS[request.tier],
      max_tokens: request.maxTokens ?? 16_000,
      system: request.system,
      messages: [{ role: "user" as const, content: request.prompt }],
      output_config: { effort: EFFORT[request.tier] },
      // Haiku has no server-side fallback; Sonnet re-runs a declined request on the default chain.
      ...(smart ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
    };
  }
}

interface MessageLike {
  model: string;
  stop_reason: string | null;
  stop_details?: { category?: string | null } | null;
  usage: { input_tokens: number; output_tokens: number };
}

function assertNotRefused(message: MessageLike): void {
  if (message.stop_reason === "refusal") {
    throw new AiRefusalError(message.stop_details?.category ?? null);
  }
}

function usageOf(message: MessageLike) {
  return {
    model: message.model,
    tokensIn: message.usage.input_tokens,
    tokensOut: message.usage.output_tokens,
  };
}

/** Builds the live provider from env keys. Apps call this once at startup. */
export function createLiveAiProvider(options: {
  anthropicApiKey: string;
  openaiApiKey: string;
  recorder?: CallRecorder;
  onRecordError?: (error: unknown) => void;
}): LiveAiProvider {
  return new LiveAiProvider({
    anthropic: new Anthropic({ apiKey: options.anthropicApiKey }),
    openai: new OpenAI({ apiKey: options.openaiApiKey }),
    ...(options.recorder ? { recorder: options.recorder } : {}),
    ...(options.onRecordError ? { onRecordError: options.onRecordError } : {}),
  });
}
