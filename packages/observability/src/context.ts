import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

/** Fields attached to every log line written while the context is active. */
export interface LogContext {
  requestId: string;
  userId?: string | undefined;
  itemId?: string | undefined;
}

const storage = new AsyncLocalStorage<LogContext>();

export function newRequestId(): string {
  return randomUUID();
}

/** Runs `fn` with `context`; nested calls see it through `getLogContext()`. */
export function runWithContext<T>(context: LogContext, fn: () => T): T {
  return storage.run(context, fn);
}

/** Runs `fn` with extra fields added to the current context (or a fresh request id). */
export function withContextFields<T>(fields: Partial<LogContext>, fn: () => T): T {
  const current = storage.getStore() ?? { requestId: newRequestId() };
  return storage.run({ ...current, ...fields }, fn);
}

export function getLogContext(): LogContext | undefined {
  return storage.getStore();
}
