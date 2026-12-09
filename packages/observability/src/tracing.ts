import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { UndiciInstrumentation } from "@opentelemetry/instrumentation-undici";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { NodeSDK } from "@opentelemetry/sdk-node";

export interface TracingConfig {
  service: string;
  /** Spans go to the same Better Stack source as logs. Without it tracing stays off (no-op). */
  betterStack?: { sourceToken: string; ingestingHost: string } | undefined;
}

/**
 * Starts OpenTelemetry for the process. Outgoing fetch calls (OpenAI, Telegram, page
 * downloads) get spans automatically; `withSpan` (from the package root) adds our own. Call it once, first thing.
 */
export function startTracing(config: TracingConfig): { shutdown: () => Promise<void> } | undefined {
  if (!config.betterStack) return undefined;
  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      "service.name": `recall-${config.service}`,
      "deployment.environment.name": process.env.NODE_ENV ?? "development",
    }),
    traceExporter: new OTLPTraceExporter({
      url: `https://${config.betterStack.ingestingHost}/v1/traces`,
      headers: { Authorization: `Bearer ${config.betterStack.sourceToken}` },
    }),
    instrumentations: [new UndiciInstrumentation()],
  });
  sdk.start();
  return { shutdown: () => sdk.shutdown() };
}
