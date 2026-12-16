import { parseEnv } from "@recall/core";
import { createServiceRuntime, onShutdown } from "@recall/core/service-runtime";
import { runWorker, workerEnvSchema } from "./run";

// The worker alone (local development). Production runs bot and worker together: see server.ts.
const env = parseEnv(workerEnvSchema);
const runtime = await createServiceRuntime({ service: "worker", ...env });
const stopWorker = await runWorker(env, runtime);
onShutdown(runtime.logger, () => runtime.close([stopWorker]));
