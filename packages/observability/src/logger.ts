import { context as otelContext, trace } from "@opentelemetry/api";
import pino, { type DestinationStream, type Logger, type LoggerOptions } from "pino";
import { getLogContext } from "./context";

export type { Logger } from "pino";

export interface LoggerConfig {
  service: "web" | "bot" | "worker" | (string & {});
  level?: LoggerOptions["level"];
  /** When set, logs also go to Better Stack (from a worker thread, stdout stays on). */
  betterStack?: { sourceToken: string; ingestingHost: string } | undefined;
  /** Test hook: write JSON lines here instead of stdout. */
  destination?: DestinationStream;
}

/** Keys whose values never reach the logs. */
const REDACT = [
  "*.token",
  "*.apiKey",
  "*.password",
  "*.authorization",
  "headers.authorization",
  "headers.cookie",
];

export function createLogger(config: LoggerConfig): Logger {
  const options: LoggerOptions = {
    level: config.level ?? process.env.LOG_LEVEL ?? "info",
    base: { service: config.service, env: process.env.NODE_ENV ?? "development" },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: REDACT, censor: "[redacted]" },
    formatters: { level: (label) => ({ level: label }) },
    mixin() {
      const span = trace.getSpan(otelContext.active())?.spanContext();
      const traceId = span && trace.isSpanContextValid(span) ? { trace_id: span.traceId } : {};
      const context = getLogContext();
      if (!context) return traceId;
      return {
        ...traceId,
        request_id: context.requestId,
        ...(context.userId ? { user_id: context.userId } : {}),
        ...(context.itemId ? { item_id: context.itemId } : {}),
      };
    },
  };
  if (config.destination) return pino(options, config.destination);
  if (!config.betterStack) return pino(options);
  // pino transports serialize their options, so formatters that return objects are not allowed.
  const { formatters: _ignored, ...transportSafe } = options;
  return pino(
    transportSafe,
    pino.transport({
      targets: [
        { target: "pino/file", options: { destination: 1 } },
        {
          target: "@logtail/pino",
          options: {
            sourceToken: config.betterStack.sourceToken,
            options: { endpoint: `https://${config.betterStack.ingestingHost}` },
          },
        },
      ],
    }),
  );
}
