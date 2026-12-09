/** Next.js calls this once per server start; tracing only runs in the Node.js runtime. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { envSchema, parseEnv } = await import("@recall/core");
  const env = parseEnv(
    envSchema.pick({ BETTERSTACK_SOURCE_TOKEN: true, BETTERSTACK_INGESTING_HOST: true }),
  );
  if (!env.BETTERSTACK_SOURCE_TOKEN || !env.BETTERSTACK_INGESTING_HOST) return;
  const { startTracing } = await import("@recall/observability/tracing");
  startTracing({
    service: "web",
    betterStack: {
      sourceToken: env.BETTERSTACK_SOURCE_TOKEN,
      ingestingHost: env.BETTERSTACK_INGESTING_HOST,
    },
  });
}
