export interface HealthReport {
  status: "ok" | "degraded";
  checks: { database: "ok" | "down" };
  time: string;
}

/** Pings dependencies with a timeout; never throws, so the probe always answers. */
export async function checkHealth(
  pingDatabase: () => Promise<unknown>,
  timeoutMs = 2_000,
): Promise<HealthReport> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("database ping timed out")), timeoutMs);
  });
  const database = await Promise.race([pingDatabase(), timeout]).then(
    () => "ok" as const,
    () => "down" as const,
  );
  clearTimeout(timer);
  return {
    status: database === "ok" ? "ok" : "degraded",
    checks: { database },
    time: new Date().toISOString(),
  };
}
