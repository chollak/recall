import { SpanStatusCode, trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runWithContext } from "./context";
import { withSpan } from "./span";
import { startTracing } from "./tracing";

const exporter = new InMemorySpanExporter();

beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});

afterAll(() => {
  trace.disable();
});

describe("withSpan", () => {
  it("records ids from the log context and the result", async () => {
    const result = await runWithContext({ requestId: "r1", itemId: "i1" }, () =>
      withSpan("process_item", { "item.type": "link" }, async () => 42),
    );
    expect(result).toBe(42);
    const span = exporter.getFinishedSpans().find((s) => s.name === "process_item");
    expect(span?.attributes).toMatchObject({
      request_id: "r1",
      item_id: "i1",
      "item.type": "link",
    });
    expect(span?.status.code).toBe(SpanStatusCode.UNSET);
  });

  it("marks the span failed and rethrows", async () => {
    await expect(
      withSpan("boom", {}, async () => Promise.reject(new Error("nope"))),
    ).rejects.toThrow("nope");
    const span = exporter.getFinishedSpans().find((s) => s.name === "boom");
    expect(span?.status.code).toBe(SpanStatusCode.ERROR);
    expect(span?.events.map((e) => e.name)).toContain("exception");
  });
});

describe("startTracing", () => {
  it("stays off without Better Stack settings", () => {
    expect(startTracing({ service: "test" })).toBeUndefined();
  });
});
