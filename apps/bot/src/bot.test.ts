import {
  createItem,
  createLoginRequest,
  getItem,
  getThought,
  listItems,
  listUpcomingReminders,
  saveItemThoughts,
  scheduleReminder,
  setThoughtMessageId,
  upsertTelegramUser,
} from "@recall/db";
import { createTestDb, type TestDb } from "@recall/db/testing";
import { createLogger } from "@recall/observability";
import type { Bot } from "grammy";
import type { BotFullInfo, Message, Update } from "grammy/types";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createBot, formatAnswer, TEXT } from "./bot";

const botInfo: BotFullInfo = {
  id: 1,
  is_bot: true,
  first_name: "Recall",
  username: "recall_test_bot",
  can_join_groups: false,
  can_read_all_group_messages: false,
  supports_guest_queries: false,
  supports_inline_queries: false,
  needs_inline_query_location: false,
  can_connect_to_business: false,
  has_main_web_app: false,
  has_topics_enabled: false,
  allows_users_to_create_topics: false,
  has_topic_sidebar: false,
  can_manage_bots: false,
  supports_join_request_queries: false,
};

const from = { id: 1001, is_bot: false, first_name: "Шукур", last_name: "Т" } as const;
const chat = { id: from.id, type: "private", first_name: from.first_name } as const;

let handle: TestDb;
let bot: Bot;
let sent: { method: string; payload: Record<string, unknown> }[];
const onItemSaved = vi.fn(async () => undefined);
const ask = vi.fn(async (_userId: string, _question: string) => ({
  answer: "PARA делит заметки на четыре папки [1].",
  citations: [{ n: 1, itemId: "i1", title: "Метод PARA", url: "https://fortelabs.com/blog/para/" }],
}));
let updateId = 0;
let messageId = 0;
/** Ids of messages the bot "sends", unique across tests. */
let sentId = 0;

function update(message: Partial<Message>): Update {
  updateId += 1;
  messageId += 1;
  return {
    update_id: updateId,
    message: { message_id: messageId, date: 0, chat, from, ...message } as Update["message"] & {},
  };
}

const command = (text: string) =>
  update({
    text,
    entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]?.length ?? 0 }],
  });

const replies = () => sent.filter((c) => c.method === "sendMessage").map((c) => c.payload.text);

beforeAll(async () => {
  handle = await createTestDb();
  bot = createBot(
    "test-token",
    {
      db: handle.db,
      logger: createLogger({ service: "bot-test", level: "silent" }),
      onItemSaved,
      ask,
    },
    botInfo,
  );
  // Intercept every Bot API call: nothing leaves the process.
  bot.api.config.use(async (_prev, method, payload) => {
    sent.push({ method, payload: payload as Record<string, unknown> });
    sentId += 1;
    const result = method === "sendMessage" ? { message_id: 5000 + sentId } : true;
    return { ok: true, result } as never;
  });
}, 30_000);

afterAll(async () => {
  await handle.close();
});

beforeEach(() => {
  sent = [];
  onItemSaved.mockClear();
});

async function me() {
  return upsertTelegramUser(handle.db, { telegramId: from.id, displayName: "Шукур Т" });
}

describe("bot", () => {
  it("greets on /start and registers the user", async () => {
    await bot.handleUpdate(command("/start"));
    expect(replies()).toEqual([TEXT.welcome]);
    expect((await me()).displayName).toBe("Шукур Т");
  });

  it("confirms a web login from the deep link, once", async () => {
    const { code } = await createLoginRequest(handle.db);
    await bot.handleUpdate(command(`/start login_${code}`));
    await bot.handleUpdate(command(`/start login_${code}`));
    expect(replies()).toEqual([TEXT.loginOk, TEXT.loginExpired]);
  });

  it("saves a bare link as a link item and queues it", async () => {
    const text = "https://example.com/article";
    await bot.handleUpdate(
      update({ text, entities: [{ type: "url", offset: 0, length: text.length }] }),
    );
    const [item] = await listItems(handle.db, (await me()).id, { limit: 1 });
    expect(item).toMatchObject({ type: "link", sourceUrl: text, status: "new" });
    expect(onItemSaved).toHaveBeenCalledOnce();
    expect(replies()[0]).toMatch(/Ссылка сохранена/);
  });

  it("saves every link of a message as its own record, with the comment on each", async () => {
    const note = "UI скиллы надо изучить";
    const urls = [
      "https://impeccable.style/",
      "https://uupm.cc/",
      "https://github.com/a/skills/blob/main/SKILL.md",
    ];
    const text = `${note} ${urls.join(" ")}`;
    const entities = urls.map((u) => ({
      type: "url" as const,
      offset: text.indexOf(u),
      length: u.length,
    }));
    const message = update({ text, entities });
    await bot.handleUpdate(message);
    const items = await listItems(handle.db, (await me()).id, { limit: 3 });
    expect(items.map((i) => i.sourceUrl).sort()).toEqual([...urls].sort());
    expect(items.every((i) => i.type === "link" && i.rawText === note)).toBe(true);
    expect(onItemSaved).toHaveBeenCalledTimes(3);
    expect(replies()).toEqual([TEXT.links(3, 0)]);

    // A webhook retry and a later message with a known link add nothing new.
    await bot.handleUpdate(message);
    const again = "ещё https://uupm.cc/ https://x.dev/new";
    await bot.handleUpdate(
      update({
        text: again,
        entities: [
          { type: "url", offset: again.indexOf("https://uupm"), length: 16 },
          { type: "url", offset: again.indexOf("https://x.dev"), length: 17 },
        ],
      }),
    );
    expect(onItemSaved).toHaveBeenCalledTimes(4);
    expect(replies().slice(1)).toEqual([TEXT.links(0, 3), TEXT.links(1, 1)]);
  });

  it("does not save the same link twice", async () => {
    const text = "https://example.com/article";
    await bot.handleUpdate(
      update({ text, entities: [{ type: "url", offset: 0, length: text.length }] }),
    );
    expect(onItemSaved).not.toHaveBeenCalled();
    expect(replies()[0]).toMatch(/уже есть в базе/);
  });

  it("saves a voice message with its file id for the worker", async () => {
    await bot.handleUpdate(
      update({ voice: { file_id: "voice-1", file_unique_id: "u1", duration: 12 } }),
    );
    const [item] = await listItems(handle.db, (await me()).id, { limit: 1 });
    expect(item).toMatchObject({ type: "voice", telegramFileId: "voice-1", mediaDurationSec: 12 });
  });

  it("does not duplicate a retried update", async () => {
    const u = update({ text: "мысль на потом" });
    await bot.handleUpdate(u);
    await bot.handleUpdate(u);
    expect(onItemSaved).toHaveBeenCalledOnce();
    expect(replies()).toEqual([expect.stringMatching(/Заметка/), TEXT.duplicate]);
  });

  it("adds a reply to the record and re-queues it, by own message or the bot's reply", async () => {
    const original = update({ text: "Состав команды: Азиз, Бобур" });
    await bot.handleUpdate(original);
    const savedReply = 5000 + sentId;
    const originalId = original.message?.message_id ?? 0;
    await bot.handleUpdate(
      update({
        text: "Команда называется Credits",
        reply_to_message: { message_id: savedReply } as NonNullable<Message["reply_to_message"]>,
      }),
    );
    await bot.handleUpdate(
      update({
        text: "Тимлид Азиз",
        reply_to_message: { message_id: originalId } as NonNullable<Message["reply_to_message"]>,
      }),
    );
    const [item] = await listItems(handle.db, (await me()).id, { limit: 1 });
    expect(item?.rawText).toBe(
      "Состав команды: Азиз, Бобур\n\nКоманда называется Credits\n\nТимлид Азиз",
    );
    expect(item?.status).toBe("new");
    expect(onItemSaved).toHaveBeenCalledTimes(3);
    expect(replies().slice(1)).toEqual([
      TEXT.amended("без названия"),
      TEXT.amended("без названия"),
    ]);
  });

  it("replaces the text when a saved message is edited", async () => {
    const original = update({ text: "встреча в пятницу" });
    await bot.handleUpdate(original);
    updateId += 1;
    await bot.handleUpdate({
      update_id: updateId,
      edited_message: {
        ...(original.message as Message),
        text: "встреча в субботу",
        edit_date: 1,
      } as Update["edited_message"] & {},
    });
    const [item] = await listItems(handle.db, (await me()).id, { limit: 1 });
    expect(item?.rawText).toBe("встреча в субботу");
    expect(replies().at(-1)).toBe(TEXT.edited("без названия"));
  });

  it("explains what it can't save yet", async () => {
    await bot.handleUpdate(update({ sticker: {} as NonNullable<Message["sticker"]> }));
    expect(replies()).toEqual([TEXT.unsupported]);
  });

  it("answers /ask with sources and explains empty questions", async () => {
    await bot.handleUpdate(command("/ask что такое PARA?"));
    await bot.handleUpdate(command("/ask"));
    expect(ask).toHaveBeenCalledWith((await me()).id, "что такое PARA?");
    expect(replies()).toEqual([
      "PARA делит заметки на четыре папки [1].\n\nИсточники:\n[1] Метод PARA — https://fortelabs.com/blog/para/",
      TEXT.askUsage,
    ]);
  });

  it("ignores group chats", async () => {
    await bot.handleUpdate(
      update({ text: "привет", chat: { id: -5, type: "group", title: "Друзья" } }),
    );
    expect(sent).toEqual([]);
  });

  it("keeps the item and still confirms when queueing fails", async () => {
    onItemSaved.mockRejectedValueOnce(new Error("queue down"));
    await bot.handleUpdate(update({ text: "ещё мысль" }));
    expect(replies()).toEqual(["Заметка сохранена."]);
    const [item] = await listItems(handle.db, (await me()).id, { limit: 1 });
    expect(item && (await getItem(handle.db, item.userId, item.id))?.rawText).toBe("ещё мысль");
  });

  it("handles reminder buttons once and removes them", async () => {
    const user = await me();
    const item = await createItem(handle.db, user.id, { type: "note", rawText: "позвонить" });
    await scheduleReminder(handle.db, user.id, item.id, new Date("2099-01-01T09:00:00Z"));
    const [reminder] = await listUpcomingReminders(handle.db, user.id);
    if (!reminder) throw new Error("no reminder");
    const press = (data: string): Update => {
      updateId += 1;
      return {
        update_id: updateId,
        callback_query: {
          id: `cb${updateId}`,
          from,
          chat_instance: "ci",
          data,
          message: { message_id: 77, date: 0, chat, text: "⏰ Напоминание: позвонить" },
        },
      } as Update;
    };
    await bot.handleUpdate(press(`rem:day:${reminder.id}`));
    const [moved] = await listUpcomingReminders(handle.db, user.id);
    expect(moved && moved.remindAt.getTime() - Date.now()).toBeGreaterThan(86_000_000);
    expect(sent.map((c) => c.method)).toEqual(["answerCallbackQuery", "editMessageText"]);
    expect(sent[1]?.payload).toMatchObject({
      message_id: 77,
      text: `⏰ Напоминание: позвонить\n\n${TEXT.reminderDay}`,
    });

    sent = [];
    await bot.handleUpdate(press(`rem:done:${reminder.id}`));
    expect(await listUpcomingReminders(handle.db, user.id)).toEqual([]);
    await bot.handleUpdate(press(`rem:done:${reminder.id}`));
    expect(
      sent.filter((c) => c.method === "answerCallbackQuery").map((c) => c.payload.text),
    ).toEqual([TEXT.reminderDone, TEXT.reminderGone]);
  });

  it("keeps, skips and records takes on thoughts", async () => {
    const user = await me();
    const source = await createItem(handle.db, user.id, { type: "link", sourceUrl: "https://a.b" });
    const [a, b] = await saveItemThoughts(handle.db, user.id, source.id, [
      { title: "Мысль А", body: "a", quote: null, status: "proposed", embedding: [] },
      { title: "Мысль Б", body: "b", quote: null, status: "proposed", embedding: [] },
    ]);
    const aId = a?.id as string;
    const bId = b?.id as string;
    const press = (data: string, messageIdOf: number): Update => {
      updateId += 1;
      return {
        update_id: updateId,
        callback_query: {
          id: `cb${updateId}`,
          from,
          chat_instance: "ci",
          data,
          message: { message_id: messageIdOf, date: 0, chat, text: "💡 Мысль" },
        },
      } as Update;
    };
    await bot.handleUpdate(press(`th:keep:${aId}`, 901));
    expect((await getThought(handle.db, user.id, aId))?.status).toBe("kept");
    expect(sent[1]?.payload).toMatchObject({ text: `💡 Мысль\n\n${TEXT.thoughtKept}` });

    await bot.handleUpdate(press(`th:skip:${bId}`, 902));
    expect((await getThought(handle.db, user.id, bId))?.status).toBe("dismissed");

    // A text reply to the thought message becomes the take.
    await setThoughtMessageId(handle.db, user.id, aId, 901);
    sent = [];
    await bot.handleUpdate(
      update({
        text: "согласен, проверял",
        reply_to_message: { message_id: 901, date: 0, chat } as NonNullable<
          Message["reply_to_message"]
        >,
      }),
    );
    expect((await getThought(handle.db, user.id, aId))?.userTake).toBe("согласен, проверял");
    expect(replies()).toEqual([TEXT.takeSaved("Мысль А")]);

    // A voice reply is saved as a record and queued; the worker fills the take in.
    onItemSaved.mockClear();
    await bot.handleUpdate(
      update({
        voice: { file_id: "voice-take", file_unique_id: "vt", duration: 5 },
        reply_to_message: { message_id: 901, date: 0, chat } as NonNullable<
          Message["reply_to_message"]
        >,
      }),
    );
    expect(onItemSaved).toHaveBeenCalledOnce();
    expect(replies()).toContain(TEXT.takeVoice);
  });
});

describe("formatAnswer", () => {
  it("names the topic pages and lists the cited sources", () => {
    expect(
      formatAnswer({
        answer: "Смотрят оборот [1].",
        citations: [{ n: 1, itemId: "i", title: "Статья", url: "https://x.dev" }],
        topics: [{ id: "t", title: "Скоринг" }],
      }),
    ).toBe("Смотрят оборот [1].\n\nИз тем: «Скоринг»\n\nИсточники:\n[1] Статья — https://x.dev");
    expect(formatAnswer({ answer: "Нет.", citations: [] })).toBe("Нет.");
  });
});
