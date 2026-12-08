/** USD per 1M tokens. Source: provider price pages, 2026-12. Update when prices change. */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-sonnet-5": { input: 2, output: 10 },
  "text-embedding-3-small": { input: 0.02, output: 0 },
};

/** Cost of one call in USD; unknown models cost 0 so a missing price never breaks a request. */
export function costUsd(model: string, tokensIn: number, tokensOut: number): number {
  const price = PRICES[model];
  if (!price) return 0;
  return (tokensIn * price.input + tokensOut * price.output) / 1_000_000;
}
