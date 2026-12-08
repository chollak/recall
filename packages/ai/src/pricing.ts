/** USD per 1M tokens. Source: developers.openai.com/api/docs/pricing, 2026-12. Update when prices change. */
const PRICES: Record<string, { input: number; output: number }> = {
  "gpt-6-luna": { input: 0.1, output: 0.5 },
  "gpt-6.2-sol": { input: 2, output: 10 },
  "text-embedding-3-small": { input: 0.02, output: 0 },
};

/** USD per audio minute for speech-to-text. Same source. */
const PER_MINUTE: Record<string, number> = {
  "gpt-4o-mini-transcribe": 0.003,
  "gpt-4o-transcribe": 0.006,
};

/** Cost of one call in USD; unknown models cost 0 so a missing price never breaks a request. */
export function costUsd(
  model: string,
  tokensIn: number,
  tokensOut: number,
  audioSeconds = 0,
): number {
  const perMinute = PER_MINUTE[model];
  if (perMinute !== undefined) return (audioSeconds / 60) * perMinute;
  // Responses name a dated snapshot (gpt-6-luna-2026-10-01); match the longest known prefix.
  const key = Object.keys(PRICES)
    .filter((k) => model === k || model.startsWith(`${k}-`))
    .sort((a, b) => b.length - a.length)[0];
  const price = key ? PRICES[key] : undefined;
  if (!price) return 0;
  return (tokensIn * price.input + tokensOut * price.output) / 1_000_000;
}
