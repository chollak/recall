import { parseEnv } from "@recall/core";
import { createServiceRuntime, onShutdown } from "@recall/core/service-runtime";
import { botEnvSchema } from "./env";
import { runBot } from "./run";

// The bot alone (local development). Production runs it inside the worker process: see worker/src/server.ts.
const env = parseEnv(botEnvSchema);
const runtime = await createServiceRuntime({ service: "bot", ...env });
const stopBot = await runBot(env, runtime);
onShutdown(runtime.logger, () => runtime.close([stopBot]));
