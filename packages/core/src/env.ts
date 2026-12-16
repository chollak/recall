import { z } from "zod";

/**
 * Environment schema shared by every app. Each app picks the keys it needs
 * with `.pick()` so a missing secret fails at startup, not in production traffic.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.url(),
  TELEGRAM_BOT_TOKEN: z.string().min(1),
  TELEGRAM_WEBHOOK_SECRET: z.string().min(16),
  /** Bot username without @, used for the web login deep link. */
  TELEGRAM_BOT_USERNAME: z.string().min(1),
  OPENAI_API_KEY: z.string().min(1),
  BETTERSTACK_SOURCE_TOKEN: z.string().min(1).optional(),
  BETTERSTACK_INGESTING_HOST: z.string().min(1).optional(),
  /** Better Stack heartbeat the worker pings after each sweep; an alert fires when it stops. */
  BETTERSTACK_HEARTBEAT_URL: z.url().optional(),
  /**
   * Encrypts stored credentials (an iCloud app password). Optional: without it the key is
   * derived from TELEGRAM_WEBHOOK_SECRET. Changing it means reconnecting contacts.
   */
  CREDENTIALS_KEY: z.string().min(16).optional(),
  /**
   * Background jobs the Go backend runs instead of the Node worker, comma-separated
   * (e.g. "reminders"). The Node worker skips them; Go runs the same list.
   */
  GO_JOBS: z.string().optional(),
  /** The Go program's internal API, which does the web app's AI work (go/internal/api). */
  RECALL_GO_URL: z.url().default("http://recall-go:8081"),
});

/** The job names in GO_JOBS, trimmed, without empties. */
export function goJobs(value: string | undefined): ReadonlySet<string> {
  return new Set(
    (value ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

/** The secret stored credentials are encrypted with. */
export function credentialsSecret(env: {
  CREDENTIALS_KEY?: string | undefined;
  TELEGRAM_WEBHOOK_SECRET?: string | undefined;
}): string | null {
  return env.CREDENTIALS_KEY ?? env.TELEGRAM_WEBHOOK_SECRET ?? null;
}

export type Env = z.infer<typeof envSchema>;

export class EnvError extends Error {
  override name = "EnvError";
}

/**
 * Parse `source` with `schema`; throws EnvError listing every bad key at once.
 * Empty values count as unset, so a `.env` copied from `.env.example` works as is.
 */
export function parseEnv<S extends z.ZodType>(
  schema: S,
  source: Record<string, string | undefined> = process.env,
): z.infer<S> {
  const present = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ""));
  const result = schema.safeParse(present);
  if (!result.success) {
    const keys = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new EnvError(`Invalid environment:\n  ${keys.join("\n  ")}`);
  }
  return result.data;
}
