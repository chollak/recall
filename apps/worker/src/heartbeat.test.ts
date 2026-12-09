import { describe, expect, it, vi } from "vitest";
import { createHeartbeat } from "./heartbeat";

describe("createHeartbeat", () => {
  it("does nothing without a URL", async () => {
    const fetchImpl = vi.fn();
    await createHeartbeat(undefined, vi.fn(), fetchImpl as unknown as typeof fetch)();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("pings the URL and reports failures without throwing", async () => {
    const onError = vi.fn();
    const ok = vi.fn(async () => new Response(null, { status: 200 }));
    await createHeartbeat("https://hb.example/1", onError, ok as unknown as typeof fetch)();
    expect(ok).toHaveBeenCalledWith("https://hb.example/1", expect.anything());
    expect(onError).not.toHaveBeenCalled();

    const down = vi.fn(async () => {
      throw new Error("offline");
    });
    await createHeartbeat("https://hb.example/1", onError, down as unknown as typeof fetch)();
    const bad = vi.fn(async () => new Response(null, { status: 500 }));
    await createHeartbeat("https://hb.example/1", onError, bad as unknown as typeof fetch)();
    expect(onError).toHaveBeenCalledTimes(2);
  });
});
