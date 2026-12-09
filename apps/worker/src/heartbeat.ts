/**
 * Pings the Better Stack heartbeat after a healthy sweep. Silence for longer than the
 * heartbeat's period plus grace opens an incident: the worker is down or stuck.
 * A failed ping is not worth more than a warning; the next sweep tries again.
 */
export function createHeartbeat(
  url: string | undefined,
  onError: (err: unknown) => void,
  fetchImpl: typeof fetch = fetch,
): () => Promise<void> {
  if (!url) return async () => undefined;
  return async () => {
    try {
      const res = await fetchImpl(url, { method: "GET", signal: AbortSignal.timeout(10_000) });
      if (!res.ok) onError(new Error(`heartbeat http ${res.status}`));
    } catch (err) {
      onError(err);
    }
  };
}
