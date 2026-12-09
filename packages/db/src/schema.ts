import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";

/** Embedding size of OpenAI text-embedding-3-small. Changing it needs a migration and a re-embed. */
export const EMBEDDING_DIMENSIONS = 1536;

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
const userRef = () =>
  uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });

export const planEnum = pgEnum("plan", ["free", "pro"]);
export const itemTypeEnum = pgEnum("item_type", ["link", "note", "voice", "telegram_post"]);
export const itemKindEnum = pgEnum("item_kind", ["idea", "task", "note", "reminder", "contact"]);
export const paraEnum = pgEnum("para", ["inbox", "project", "area", "resource", "archive"]);
export const itemStatusEnum = pgEnum("item_status", ["new", "processing", "ready", "failed"]);
export const tagSourceEnum = pgEnum("tag_source", ["ai", "user"]);
export const reminderStatusEnum = pgEnum("reminder_status", [
  "pending",
  "sent",
  "done",
  "cancelled",
]);

export const users = pgTable("users", {
  id: id(),
  email: text("email").unique(),
  telegramId: bigint("telegram_id", { mode: "number" }).unique(),
  displayName: text("display_name"),
  timezone: text("timezone").notNull().default("Asia/Tashkent"),
  plan: planEnum("plan").notNull().default("free"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const items = pgTable(
  "items",
  {
    id: id(),
    userId: userRef(),
    type: itemTypeEnum("type").notNull(),
    kind: itemKindEnum("kind"),
    para: paraEnum("para").notNull().default("inbox"),
    status: itemStatusEnum("status").notNull().default("new"),
    sourceUrl: text("source_url"),
    rawText: text("raw_text"),
    cleanText: text("clean_text"),
    title: text("title"),
    summary: text("summary"),
    error: text("error"),
    telegramMessageId: bigint("telegram_message_id", { mode: "number" }),
    /** The bot's "saved" reply; replying to it amends this item. */
    botReplyId: bigint("bot_reply_id", { mode: "number" }),
    /** Telegram file_id of a voice or audio message; the worker downloads it for transcription. */
    telegramFileId: text("telegram_file_id"),
    mediaDurationSec: integer("media_duration_sec"),
    /** When the person confirmed the AI's filing in the inbox; null = still waiting for a look. */
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("items_user_created_idx").on(t.userId, t.createdAt.desc()),
    index("items_user_status_idx").on(t.userId, t.status),
    // Telegram retries webhooks; one message must become one item.
    uniqueIndex("items_user_tg_message_uq").on(t.userId, t.telegramMessageId),
  ],
);

export const chunks = pgTable(
  "chunks",
  {
    id: id(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    text: text("text").notNull(),
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }),
    tsv: tsvector("tsv").generatedAlwaysAs(sql`to_tsvector('simple', "text")`),
  },
  (t) => [
    uniqueIndex("chunks_item_idx_uq").on(t.itemId, t.idx),
    index("chunks_embedding_hnsw").using("hnsw", t.embedding.op("vector_cosine_ops")),
    index("chunks_tsv_gin").using("gin", t.tsv),
  ],
);

export const tags = pgTable(
  "tags",
  {
    id: id(),
    userId: userRef(),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("tags_user_name_uq").on(t.userId, t.name)],
);

export const itemTags = pgTable(
  "item_tags",
  {
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
    source: tagSourceEnum("source").notNull(),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.tagId] })],
);

export const itemLinks = pgTable(
  "item_links",
  {
    fromItemId: uuid("from_item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    toItemId: uuid("to_item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    score: real("score").notNull(),
  },
  (t) => [primaryKey({ columns: [t.fromItemId, t.toItemId] })],
);

export const people = pgTable(
  "people",
  {
    id: id(),
    userId: userRef(),
    name: text("name").notNull(),
    aliases: text("aliases").array().notNull().default(sql`'{}'::text[]`),
    notes: text("notes"),
    howMet: text("how_met"),
    /** The user knows this person personally; paths to everyone else start from these people. */
    knownDirectly: boolean("known_directly").notNull().default(true),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("people_user_name_idx").on(t.userId, t.name)],
);

export const personEdges = pgTable(
  "person_edges",
  {
    fromPersonId: uuid("from_person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    toPersonId: uuid("to_person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    relation: text("relation"),
    strength: smallint("strength").notNull().default(2),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.fromPersonId, t.toPersonId] })],
);

export const itemPeople = pgTable(
  "item_people",
  {
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.personId] })],
);

export const reminders = pgTable(
  "reminders",
  {
    id: id(),
    userId: userRef(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    remindAt: timestamp("remind_at", { withTimezone: true }).notNull(),
    status: reminderStatusEnum("status").notNull().default("pending"),
    createdAt: createdAt(),
  },
  (t) => [index("reminders_due_idx").on(t.status, t.remindAt)],
);

/** One weekly digest per user and week; the row is the lock that stops a second send. */
export const digests = pgTable(
  "digests",
  {
    id: id(),
    userId: userRef(),
    /** Monday 00:00 of the digest's week, in the user's zone. */
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    itemCount: integer("item_count").notNull().default(0),
    text: text("text"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("digests_user_period_uq").on(t.userId, t.periodStart)],
);

export const aiCalls = pgTable(
  "ai_calls",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    purpose: text("purpose").notNull(),
    model: text("model").notNull(),
    tokensIn: integer("tokens_in").notNull().default(0),
    tokensOut: integer("tokens_out").notNull().default(0),
    costUsd: numeric("cost_usd", { precision: 10, scale: 6 }).notNull().default("0"),
    latencyMs: integer("latency_ms").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("ai_calls_user_created_idx").on(t.userId, t.createdAt)],
);

export const loginRequestStatusEnum = pgEnum("login_request_status", [
  "pending",
  "confirmed",
  "consumed",
]);

/** Web login confirmed in the Telegram bot: the browser polls by id, the bot confirms by code. */
export const loginRequests = pgTable("login_requests", {
  id: id(),
  code: text("code").notNull().unique(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  status: loginRequestStatusEnum("status").notNull().default("pending"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

/** Browser sessions; only the SHA-256 of the cookie token is stored. */
export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    userId: userRef(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);
