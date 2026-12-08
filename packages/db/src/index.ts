export { createDb, type Database, type DbHandle } from "./client";
export * from "./repositories/auth";
export * from "./repositories/embeddings";
export * from "./repositories/items";
export * from "./repositories/people";
export * from "./repositories/processing";
export * from "./repositories/users";
export * as schema from "./schema";
export { EMBEDDING_DIMENSIONS } from "./schema";
