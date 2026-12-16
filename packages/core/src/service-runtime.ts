import { createLiveAiProvider } from "@recall/ai";
import { createDb, recordAiCall } from "@recall/db";
import { createLogger, type Logger } from "@recall/observability";
import { startTracing } from "@recall/observability/tracing";
import { startQueue } from "./queue";

export interface ServiceRuntimeConfig {
  service: "bot" | "worker" | "server";
  DATABASE_URL: string;
  OPENAI_API_KEY: string;
  BETTERSTACK_SOURCE_TOKEN?: string | undefined;
  BETTERSTACK_INGESTING_HOST?: string | undefined;
}

/**
 * What bot and worker share: logger, tracing, one database pool, the AI provider and one
 * pg-boss instance. Built once per process, so bot and worker can also run in one process.
 */
export async function createServiceRuntime(config: ServiceRuntimeConfig) {
  const betterStack =
    config.BETTERSTACK_SOURCE_TOKEN && config.BETTERSTACK_INGESTING_HOST
      ? {
          sourceToken: config.BETTERSTACK_SOURCE_TOKEN,
          ingestingHost: config.BETTERSTACK_INGESTING_HOST,
        }
      : undefined;
  const logger = createLogger({ service: config.service, betterStack });
  const tracing = startTracing({ service: config.service, betterStack });
  const database = createDb(config.DATABASE_URL, { max: 5 });
  const ai = createLiveAiProvider({
    openaiApiKey: config.OPENAI_API_KEY,
    recorder: (record) => recordAiCall(database.db, record),
    onRecordError: (err) => logger.warn({ err }, "failed to record AI call"),
  });
  const queue = await startQueue(config.DATABASE_URL);
  queue.on("error", (err) => logger.error({ err }, "queue error"));
  return {
    logger,
    database,
    ai,
    queue,
    /** Stops `before` (the apps), then the queue, the database and tracing. */
    close: (before: Array<() => Promise<void>>) =>
      runInOrder(
        [
          ...before,
          () => queue.stop({ graceful: true }),
          () => database.close(),
          async () => tracing?.shutdown(),
        ],
        logger,
      ),
  };
}

export type ServiceRuntime = Awaited<ReturnType<typeof createServiceRuntime>>;

/** Runs every step even if an earlier one fails, so a stuck app never keeps the pool open. */
export async function runInOrder(
  steps: Array<() => Promise<unknown>>,
  logger: Pick<Logger, "error">,
) {
  for (const step of steps) {
    try {
      await step();
    } catch (err) {
      logger.error({ err }, "shutdown step failed");
    }
  }
}

/** Calls `stop` once on SIGINT or SIGTERM, then exits. */
export function onShutdown(logger: Pick<Logger, "info">, stop: () => Promise<void>) {
  const handle = (signal: string) => {
    logger.info({ signal }, "stopping");
    void stop().then(() => process.exit(0));
  };
  process.once("SIGINT", handle);
  process.once("SIGTERM", handle);
}
