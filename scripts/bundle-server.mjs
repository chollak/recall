// Bundles the long-running Node services into plain JS, so production runs `node dist/...`
// instead of pnpm + tsx (each kept ~100 MB of RAM and swap on the VPS).
// Workspace packages (@recall/*) are inlined; third-party packages stay external and are
// resolved from node_modules at runtime (pino transports and OpenTelemetry need real files).
import { build } from "esbuild";

const entries = {
  "apps/bot/dist/index": "apps/bot/src/index.ts",
  "apps/worker/dist/index": "apps/worker/src/index.ts",
  "packages/db/dist/migrate": "packages/db/src/migrate.ts",
};

const externalThirdParty = {
  name: "external-third-party",
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (args) =>
      args.path.startsWith("@recall/") || args.path.startsWith("node:")
        ? undefined
        : { path: args.path, external: true },
    );
  },
};

for (const [out, entry] of Object.entries(entries)) {
  await build({
    entryPoints: { [out.split("/").pop()]: entry },
    outdir: out.slice(0, out.lastIndexOf("/")),
    bundle: true,
    platform: "node",
    target: "node22",
    format: "esm",
    sourcemap: true,
    logLevel: "warning",
    plugins: [externalThirdParty],
  });
}
