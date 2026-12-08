import type { z } from "zod";
import { AiOutputError } from "./errors";
import type {
  AiProvider,
  AudioInput,
  CallContext,
  GenerateObjectRequest,
  GenerateRequest,
} from "./types";
import { EMBEDDING_DIMENSIONS } from "./types";

export interface FakeCall {
  method: "generateText" | "generateObject" | "embed" | "transcribe";
  purpose: string;
  input: unknown;
}

/**
 * Deterministic provider for tests: no network, no cost.
 * Structured answers are canned per `purpose`; embeddings are stable hashes of the text,
 * so equal texts get equal vectors and similar-looking tests stay reproducible.
 */
export class FakeAiProvider implements AiProvider {
  readonly calls: FakeCall[] = [];
  readonly #objects = new Map<string, unknown>();
  readonly #texts = new Map<string, string>();
  #transcript = "fake transcript";

  /** Canned structured answer for a purpose; validated against the caller's schema. */
  respondWith(purpose: string, value: unknown): this {
    this.#objects.set(purpose, value);
    return this;
  }

  respondWithText(purpose: string, text: string): this {
    this.#texts.set(purpose, text);
    return this;
  }

  transcribeAs(text: string): this {
    this.#transcript = text;
    return this;
  }

  async generateText(request: GenerateRequest): Promise<string> {
    this.calls.push({ method: "generateText", purpose: request.purpose, input: request.prompt });
    return this.#texts.get(request.purpose) ?? `[fake:${request.purpose}] ${request.prompt}`;
  }

  async generateObject<S extends z.ZodType>(
    request: GenerateObjectRequest<S>,
  ): Promise<z.infer<S>> {
    this.calls.push({ method: "generateObject", purpose: request.purpose, input: request.prompt });
    if (!this.#objects.has(request.purpose)) {
      throw new AiOutputError(`FakeAiProvider: no canned answer for purpose "${request.purpose}"`);
    }
    const parsed = request.schema.safeParse(this.#objects.get(request.purpose));
    if (!parsed.success) {
      throw new AiOutputError(`FakeAiProvider: canned answer for "${request.purpose}" is invalid`);
    }
    return parsed.data;
  }

  async embed(texts: string[], context: CallContext): Promise<number[][]> {
    this.calls.push({ method: "embed", purpose: context.purpose, input: texts });
    return texts.map(fakeEmbedding);
  }

  async transcribe(audio: AudioInput, context: CallContext): Promise<string> {
    this.calls.push({ method: "transcribe", purpose: context.purpose, input: audio.filename });
    return this.#transcript;
  }
}

/** Unit vector seeded by the text's FNV-1a hash. */
export function fakeEmbedding(text: string): number[] {
  let seed = 2166136261;
  for (let i = 0; i < text.length; i++) {
    seed ^= text.charCodeAt(i);
    seed = Math.imul(seed, 16777619) >>> 0;
  }
  const vector = Array.from({ length: EMBEDDING_DIMENSIONS }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32 - 0.5;
  });
  const norm = Math.hypot(...vector);
  return vector.map((v) => v / norm);
}
