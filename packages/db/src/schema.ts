import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  customType,
  index,
  integer,
  jsonb,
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
  /** The person card that is the user themself (from contacts); relations on it are "to me". */
  selfPersonId: uuid("self_person_id"),
  /** Morning brief in Telegram: on/off and the local hour it is sent at. */
  briefEnabled: boolean("brief_enabled").notNull().default(true),
  briefHour: smallint("brief_hour").notNull().default(9),
  /** Short owner profile (projects, goals, close people) put into AI prompts; ≤ 3 600 chars. */
  profile: text("profile"),
  /** When the profile was last rewritten from the user's own notes (or by hand). */
  profileAt: timestamp("profile_at", { withTimezone: true }),
  /** Secret iCal address of the person's calendar, sealed with the credentials key; null = off. */
  calendarUrl: text("calendar_url"),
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
    /** When thoughts were extracted from this record; null = not yet. */
    thoughtsAt: timestamp("thoughts_at", { withTimezone: true }),
    /** When this record's thoughts were written into topic pages; null = not yet. */
    topicsAt: timestamp("topics_at", { withTimezone: true }),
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
    /** Where the card came from: typed or found by AI ("manual") or synced contacts ("icloud"). */
    source: text("source").notNull().default("manual"),
    /** vCard UID of a synced contact. */
    externalId: text("external_id"),
    /** "YYYY-MM-DD", or "--MM-DD" when the year is unknown. */
    birthday: text("birthday"),
    /** Who the person is to the user, e.g. «брат», «коллега». */
    relationToMe: text("relation_to_me"),
    org: text("org"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("people_user_name_idx").on(t.userId, t.name),
    uniqueIndex("people_user_external_uq").on(t.userId, t.externalId),
  ],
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

export const thoughtStatusEnum = pgEnum("thought_status", ["proposed", "kept", "dismissed"]);
export const thoughtRelationEnum = pgEnum("thought_relation", [
  "develops",
  "contradicts",
  "example",
  "similar",
]);

/**
 * One idea in a sentence or three, taken from a record. AI proposes thoughts; the person
 * keeps or dismisses each one and may add their own take. Kept thoughts come back in briefs.
 */
export const thoughts = pgTable(
  "thoughts",
  {
    id: id(),
    userId: userRef(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    /** The idea as a claim, e.g. «Онбординг важнее фич в первую неделю». */
    title: text("title").notNull(),
    body: text("body").notNull(),
    /** A short quote from the source that backs the thought. */
    quote: text("quote"),
    status: thoughtStatusEnum("status").notNull().default("proposed"),
    /** The person's own opinion on the thought. */
    userTake: text("user_take"),
    /** The bot message with this thought's buttons; a reply to it becomes the take. */
    telegramMessageId: bigint("telegram_message_id", { mode: "number" }),
    /** A voice reply being transcribed into this thought's take. */
    takeItemId: uuid("take_item_id").references(() => items.id, { onDelete: "set null" }),
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    lastShownAt: timestamp("last_shown_at", { withTimezone: true }),
    showCount: integer("show_count").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("thoughts_user_status_created_idx").on(t.userId, t.status, t.createdAt.desc()),
    index("thoughts_item_idx").on(t.itemId),
    index("thoughts_embedding_hnsw").using("hnsw", t.embedding.op("vector_cosine_ops")),
    uniqueIndex("thoughts_user_tg_message_uq").on(t.userId, t.telegramMessageId),
  ],
);

/** How two thoughts relate; stored in both directions. */
export const thoughtLinks = pgTable(
  "thought_links",
  {
    fromThoughtId: uuid("from_thought_id")
      .notNull()
      .references(() => thoughts.id, { onDelete: "cascade" }),
    toThoughtId: uuid("to_thought_id")
      .notNull()
      .references(() => thoughts.id, { onDelete: "cascade" }),
    relation: thoughtRelationEnum("relation").notNull(),
    score: real("score").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.fromThoughtId, t.toThoughtId] })],
);

/** One morning brief per user and local day; the row is the lock that stops a second send. */
export const briefs = pgTable(
  "briefs",
  {
    id: id(),
    userId: userRef(),
    /** Local date "YYYY-MM-DD" in the user's zone. */
    day: text("day").notNull(),
    text: text("text"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("briefs_user_day_uq").on(t.userId, t.day)],
);

/**
 * A topic page: a Markdown summary of everything the person saved on one subject, kept up to
 * date by AI as new thoughts arrive. Pages form a tree (an overview with subpages).
 * Citations in `body` are `[n]`, where n is `topic_sources.ref` of this page.
 */
/** What a page is about: a subject, a person from the people graph, or a project with an outcome. */
export const topicKindEnum = pgEnum("topic_kind", ["topic", "person", "project"]);

export const topics = pgTable(
  "topics",
  {
    id: id(),
    userId: userRef(),
    kind: topicKindEnum("kind").notNull().default("topic"),
    /** The person card a `person` page is about. */
    personId: uuid("person_id").references(() => people.id, { onDelete: "set null" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => topics.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    /** One sentence: what the page is about. Shown in lists and given to AI to route thoughts. */
    summary: text("summary").notNull().default(""),
    body: text("body").notNull().default(""),
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }),
    /** Bumped on every write; an update that read an older revision is refused. */
    revision: integer("revision").notNull().default(0),
    /** When the text last changed (not a rename or a move). */
    writtenAt: timestamp("written_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("topics_user_title_uq").on(t.userId, sql`lower(${t.title})`),
    index("topics_user_parent_idx").on(t.userId, t.parentId),
    index("topics_embedding_hnsw").using("hnsw", t.embedding.op("vector_cosine_ops")),
    uniqueIndex("topics_user_person_uq")
      .on(t.userId, t.personId)
      .where(sql`${t.personId} is not null`),
  ],
);

/**
 * One dated statement on a page, with where it came from. Facts are only added; when a newer
 * fact replaces one (changed job, renamed project) the old one gets `supersededAt` and moves
 * to the page's history instead of being deleted.
 */
export const topicFacts = pgTable(
  "topic_facts",
  {
    id: id(),
    userId: userRef(),
    topicId: uuid("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    statement: text("statement").notNull(),
    /** When the fact was true or learned: the source record's date, not the write time. */
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
    thoughtId: uuid("thought_id").references(() => thoughts.id, { onDelete: "set null" }),
    itemId: uuid("item_id").references(() => items.id, { onDelete: "set null" }),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    supersededBy: uuid("superseded_by").references((): AnyPgColumn => topicFacts.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (t) => [
    index("topic_facts_topic_idx").on(t.topicId, t.supersededAt, t.observedAt.desc()),
    index("topic_facts_user_idx").on(t.userId, t.createdAt),
  ],
);

/** The text of a page before each rewrite, so an automatic change can be undone. */
export const topicRevisions = pgTable(
  "topic_revisions",
  {
    id: id(),
    userId: userRef(),
    topicId: uuid("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    /** The page's `revision` this text had. */
    revision: integer("revision").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("topic_revisions_topic_rev_uq").on(t.topicId, t.revision)],
);

/** The thoughts a topic page is built from; `ref` is the citation number on that page. */
export const topicSources = pgTable(
  "topic_sources",
  {
    topicId: uuid("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    thoughtId: uuid("thought_id")
      .notNull()
      .references(() => thoughts.id, { onDelete: "cascade" }),
    ref: integer("ref").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.topicId, t.thoughtId] }),
    uniqueIndex("topic_sources_topic_ref_uq").on(t.topicId, t.ref),
    index("topic_sources_thought_idx").on(t.thoughtId),
  ],
);

/** A `[[Other page]]` link inside a page's text; rebuilt on every write of `from`. */
export const topicLinks = pgTable(
  "topic_links",
  {
    fromTopicId: uuid("from_topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    toTopicId: uuid("to_topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.fromTopicId, t.toTopicId] }),
    index("topic_links_to_idx").on(t.toTopicId),
  ],
);

/** A connected address book (iCloud contacts over CardDAV); one per user. */
export const contactAccounts = pgTable("contact_accounts", {
  id: id(),
  userId: userRef().unique(),
  provider: text("provider").notNull().default("icloud"),
  username: text("username").notNull(),
  /** App-specific password, AES-GCM encrypted with the server's credentials key. */
  secret: text("secret").notNull(),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  syncRequestedAt: timestamp("sync_requested_at", { withTimezone: true }),
  lastError: text("last_error"),
  contactCount: integer("contact_count").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * What Recall changed by itself (merged two people cards, rewrote a page…), for the morning
 * report and its «Отменить» button. `undo` holds what is needed to put things back.
 */
export const aiActions = pgTable(
  "ai_actions",
  {
    id: id(),
    userId: userRef(),
    /** e.g. "merge_people". */
    kind: text("kind").notNull(),
    /** One line for the report, e.g. «Склеил «Азиз» с «Азиз Каримов»». */
    summary: text("summary").notNull(),
    undo: jsonb("undo").notNull(),
    reportedAt: timestamp("reported_at", { withTimezone: true }),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("ai_actions_user_created_idx").on(t.userId, t.createdAt)],
);

/**
 * Personal tokens for the Recall MCP server (other AI apps reading the base). Only the
 * SHA-256 of the token is kept; the bot shows the token once when it is made.
 */
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: id(),
    userId: userRef(),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("api_tokens_hash_uq").on(t.tokenHash),
    index("api_tokens_user_idx").on(t.userId),
  ],
);

/**
 * A fixed set of test questions per user for the weekly search check: each is written by the
 * model from one record, and search should find that record. Topped up to 40 as the base grows.
 */
export const evalQuestions = pgTable(
  "eval_questions",
  {
    id: id(),
    userId: userRef(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("eval_questions_user_item_uq").on(t.userId, t.itemId)],
);

/** One weekly search check: share of questions whose record came first / in the top 5, and MRR. */
export const evalRuns = pgTable(
  "eval_runs",
  {
    id: id(),
    userId: userRef(),
    questions: integer("questions").notNull(),
    hitAt1: real("hit_at_1").notNull(),
    hitAt5: real("hit_at_5").notNull(),
    mrr: real("mrr").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("eval_runs_user_created_idx").on(t.userId, t.createdAt)],
);
