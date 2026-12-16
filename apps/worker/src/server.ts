import { botEnvSchema } from "@recall/bot/env";
import { runBot } from "@recall/bot/run";
import { parseEnv } from "@recall/core";
import { createServiceRuntime, onShutdown } from "@recall/core/service-runtime";
import { runWorker, workerEnvSchema } from "./run";

// Production entry: bot and worker in one Node process, sharing the logger, database pool,
// AI provider and queue. One runtime instead of two saves ~80 MB on the small VPS.
const botEnv = parseEnv(botEnvSchema);
const workerEnv = parseEnv(workerEnvSchema);
const runtime = await createServiceRuntime({ service: "server", ...workerEnv });
const stopWorker = await runWorker(workerEnv, runtime);
const stopBot = await runBot(botEnv, runtime);
onShutdown(runtime.logger, () => runtime.close([stopBot, stopWorker]));
