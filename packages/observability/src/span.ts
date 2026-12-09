import { type Attributes, SpanStatusCode, trace } from "@opentelemetry/api";
import { getLogContext } from "./context";

const tracer = () => trace.getTracer("recall");

/**
 * Runs `fn` inside a span named `name`. The span carries the request, user and item ids
 * from the log context, and records an exception and error status when `fn` throws.
 */
export async function withSpan<T>(
  name: string,
  attributes: Attributes,
  fn: () => Promise<T>,
): Promise<T> {
  const log = getLogContext();
  return tracer().startActiveSpan(name, async (span) => {
    span.setAttributes({
      ...(log ? { request_id: log.requestId } : {}),
      ...(log?.userId ? { user_id: log.userId } : {}),
      ...(log?.itemId ? { item_id: log.itemId } : {}),
      ...attributes,
    });
    try {
      return await fn();
    } catch (err) {
      span.recordException(err instanceof Error ? err : String(err));
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw err;
    } finally {
      span.end();
    }
  });
}
