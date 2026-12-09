import type { ChatAnswer } from "@recall/core/chat";
import {
  amendItem,
  closeReminder,
  confirmLoginRequest,
  type Database,
  findItemByTelegramMessage,
  type Item,
  saveTelegramItem,
  setBotReplyId,
  snoozeReminder,
  upsertTelegramUser,
} from "@recall/db";
import { type Logger, runWithContext, withContextFields, withSpan } from "@recall/observability";
import { Bot, type Context } from "grammy";
import type { BotFullInfo, User as TelegramUser } from "grammy/types";
import { type Capture, classifyMessage } from "./classify";

export interface BotDeps {
  db: Database;
  logger: Logger;
  /** Answers /ask questions over the user's base (RAG); without it /ask says it's unavailable. */
  ask?: ((userId: string, question: string) => Promise<ChatAnswer>) | undefined;
  /** Called after a new item is stored, e.g. to queue AI processing. */
  onItemSaved?: ((item: Item) => Promise<void>) | undefined;
}

export const TEXT = {
  welcome:
    "Привет! Я Recall, ваш второй мозг.\n\nПрисылайте ссылки, заметки, голосовые и пересланные посты, я всё сохраню, а ИИ разберёт и свяжет записи.\n\nВеб-версия: войдите через кнопку «Войти через Telegram».",
  help: "Просто пришлите ссылку, текст, голосовое или перешлите пост из канала.\n\n/ask вопрос — спросить свою базу, например: /ask что я сохранял про поиск?",
  askUsage: "Напишите вопрос после команды, например: /ask что я сохранял про поиск?",
  askUnavailable: "Вопросы к базе пока недоступны.",
  loginOk: "Готово, вы вошли. Вернитесь в браузер, страница откроется сама.",
  loginExpired: "Ссылка для входа устарела. Обновите страницу входа и нажмите кнопку ещё раз.",
  unsupported: "Пока я умею сохранять текст, ссылки, голосовые и посты из каналов.",
  failed: "Не получилось сохранить, попробуйте ещё раз через минуту.",
  duplicate: "Это сообщение уже сохранено.",
  amended: (title: string) => `Дополнил запись «${title}». Разберу её заново.`,
  edited: (title: string) => `Обновил запись «${title}». Разберу её заново.`,
  reminderDone: "✅ Готово",
  reminderHour: "⏰ Напомню через час",
  reminderDay: "📅 Напомню завтра в это же время",
  reminderGone: "Это напоминание уже закрыто.",
} as const;

const titleOf = (item: Item) => item.title ?? "без названия";

const SAVED: Record<Capture["type"], string> = {
  link: "Ссылка сохранена. Скоро добавлю краткое содержание и теги.",
  note: "Заметка сохранена.",
  voice: "Голосовое сохранено. Расшифрую и разберу.",
  telegram_post: "Пост сохранён.",
};

const LOGIN_PREFIX = "login_";

/** Callback data of the buttons under a delivered reminder (sent by the worker). */
const REMINDER_ACTION = /^rem:(done|hour|day):([0-9a-f-]{36})$/;
const SNOOZE_MS = { hour: 3_600_000, day: 86_400_000 } as const;

/** Plain text (no parse mode), so nothing in titles or answers needs escaping. */
export function formatAnswer({ answer, citations }: ChatAnswer): string {
  if (citations.length === 0) return answer;
  const lines = citations.map((c) => `[${c.n}] ${c.title}${c.url ? ` — ${c.url}` : ""}`);
  return `${answer}\n\nИсточники:\n${lines.join("\n")}`;
}

function displayName(from: TelegramUser): string {
  return [from.first_name, from.last_name].filter(Boolean).join(" ");
}

async function currentUser(ctx: Context, db: Database) {
  const from = ctx.from;
  if (!from) throw new Error("update without sender");
  return upsertTelegramUser(db, { telegramId: from.id, displayName: displayName(from) });
}

/**
 * Builds the bot with all handlers. `botInfo` skips the getMe call, which tests rely on.
 * Only private chats are handled; the bot ignores groups it is added to.
 */
export function createBot(token: string, deps: BotDeps, botInfo?: BotFullInfo): Bot {
  const { db, logger } = deps;
  // The record is stored; if queueing fails the worker's sweep picks it up within a minute.
  const queue = async (item: Item) => {
    await deps.onItemSaved?.(item).catch((err: unknown) => {
      logger.warn({ err }, "queueing failed, the sweep will retry");
    });
  };
  // grammY's default request timeout is 500 s. A long poll that hits a dead connection
  // (laptop sleep, Wi-Fi switch) then freezes the bot for minutes with no error. Long polls
  // wait 30 s server-side, so 60 s is enough for every call the bot makes.
  const client = { timeoutSeconds: 60 };
  const bot = new Bot(token, botInfo ? { botInfo, client } : { client });

  bot.use((ctx, next) =>
    runWithContext({ requestId: `tg-${ctx.update.update_id}` }, () =>
      withSpan("telegram_update", { "telegram.update_id": ctx.update.update_id }, async () => {
        try {
          const message = ctx.update.message;
          logger.info(
            {
              update_id: ctx.update.update_id,
              chat_type: ctx.chat?.type,
              kind: message
                ? Object.keys(message).filter(
                    (k) => !["message_id", "date", "chat", "from"].includes(k),
                  )
                : Object.keys(ctx.update).filter((k) => k !== "update_id"),
            },
            "update received",
          );
          await next();
        } catch (error) {
          logger.error({ err: error }, "bot update failed");
          if (ctx.chat) await ctx.reply(TEXT.failed).catch(() => undefined);
        }
      }),
    ),
  );

  const dm = bot.chatType("private");

  dm.command("start", async (ctx) => {
    const user = await currentUser(ctx, db);
    await withContextFields({ userId: user.id }, async () => {
      if (ctx.match.startsWith(LOGIN_PREFIX)) {
        const ok = await confirmLoginRequest(db, ctx.match.slice(LOGIN_PREFIX.length), user.id);
        logger.info({ ok }, "web login confirmation");
        await ctx.reply(ok ? TEXT.loginOk : TEXT.loginExpired);
        return;
      }
      logger.info({ payload: ctx.match ? "unknown" : "none" }, "start command");
      await ctx.reply(TEXT.welcome);
    });
  });

  dm.command("help", (ctx) => ctx.reply(TEXT.help));

  dm.command("ask", async (ctx) => {
    const question = ctx.match.trim();
    if (!question) return void (await ctx.reply(TEXT.askUsage));
    if (!deps.ask) return void (await ctx.reply(TEXT.askUnavailable));
    const user = await currentUser(ctx, db);
    await withContextFields({ userId: user.id }, async () => {
      await ctx.replyWithChatAction("typing");
      const result = await deps.ask?.(user.id, question.slice(0, 500));
      if (result)
        await ctx.reply(formatAnswer(result), { link_preview_options: { is_disabled: true } });
    });
  });

  dm.on("message", async (ctx) => {
    const user = await currentUser(ctx, db);
    await withContextFields({ userId: user.id }, async () => {
      // A text reply to a saved message (or to the bot's "saved") adds to that record.
      const replyTo = ctx.message.reply_to_message?.message_id;
      const addition = ctx.message.text?.trim();
      const target =
        replyTo && addition ? await findItemByTelegramMessage(db, user.id, replyTo) : undefined;
      if (target && addition) {
        const base = target.rawText ?? target.sourceUrl ?? target.title ?? "";
        const item = await amendItem(db, user.id, target.id, `${base}\n\n${addition}`.trim());
        if (!item) return;
        await withContextFields({ itemId: item.id }, async () => {
          logger.info({ added_chars: addition.length }, "item amended");
          await queue(item);
          await ctx.reply(TEXT.amended(titleOf(target)), {
            reply_parameters: { message_id: ctx.message.message_id },
          });
        });
        return;
      }
      const capture = classifyMessage(ctx.message);
      if (!capture) {
        await ctx.reply(TEXT.unsupported);
        return;
      }
      const { item, created } = await saveTelegramItem(db, user.id, {
        ...capture,
        telegramMessageId: ctx.message.message_id,
      });
      await withContextFields({ itemId: item.id }, async () => {
        logger.info({ type: item.type, created }, "item captured");
        const sentReply = await ctx.reply(created ? SAVED[capture.type] : TEXT.duplicate, {
          reply_parameters: { message_id: ctx.message.message_id },
        });
        if (!created) return;
        // Store the reply id before queueing, so the worker can edit it into title and tags.
        await setBotReplyId(db, user.id, item.id, sentReply.message_id);
        await queue(item);
      });
    });
  });

  // Buttons under a delivered reminder: done, in an hour, tomorrow.
  dm.callbackQuery(REMINDER_ACTION, async (ctx) => {
    const user = await currentUser(ctx, db);
    const [, action, reminderId] = ctx.match;
    if (!action || !reminderId) return;
    const ok =
      action === "done"
        ? await closeReminder(db, user.id, reminderId, "done")
        : await snoozeReminder(
            db,
            user.id,
            reminderId,
            new Date(Date.now() + SNOOZE_MS[action === "hour" ? "hour" : "day"]),
          );
    logger.info({ userId: user.id, reminderId, action, ok }, "reminder button");
    const note = !ok
      ? TEXT.reminderGone
      : action === "done"
        ? TEXT.reminderDone
        : action === "hour"
          ? TEXT.reminderHour
          : TEXT.reminderDay;
    await ctx.answerCallbackQuery({ text: note });
    const message = ctx.callbackQuery.message;
    const original = message && "text" in message ? message.text : undefined;
    // Without reply_markup the edit also removes the buttons, so they can't be pressed twice.
    if (original) await ctx.editMessageText(`${original}\n\n${note}`);
  });

  // Editing a saved text message in Telegram replaces the record's text.
  dm.on("edited_message:text", async (ctx) => {
    const user = await currentUser(ctx, db);
    await withContextFields({ userId: user.id }, async () => {
      const message = ctx.editedMessage;
      const target = await findItemByTelegramMessage(db, user.id, message.message_id);
      if (!target) return;
      const capture = classifyMessage(message);
      const text =
        capture && "rawText" in capture && capture.rawText ? capture.rawText : message.text;
      const item = await amendItem(db, user.id, target.id, text);
      if (!item) return;
      await withContextFields({ itemId: item.id }, async () => {
        logger.info({ chars: text.length }, "item edited");
        await queue(item);
        await ctx.reply(TEXT.edited(titleOf(target)), {
          reply_parameters: { message_id: message.message_id },
        });
      });
    });
  });

  return bot;
}
