import type { ChatAnswer } from "@recall/core/chat";
import {
  amendItem,
  closeReminder,
  confirmLoginRequest,
  createItem,
  type Database,
  decideThought,
  findItemBySourceUrl,
  findItemByTelegramMessage,
  findThoughtByTelegramMessage,
  type Item,
  saveTelegramItem,
  setBotReplyId,
  setThoughtTake,
  setThoughtTakeItem,
  snoozeReminder,
  upsertTelegramUser,
} from "@recall/db";
import { type Logger, runWithContext, withContextFields, withSpan } from "@recall/observability";
import { Bot, type Context } from "grammy";
import type { BotFullInfo, User as TelegramUser } from "grammy/types";
import { type Capture, classifyMessage, linkUrls } from "./classify";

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
    "Привет! Я Recall, ваш второй мозг.\n\nПрисылайте статьи, видео, заметки, голосовые и посты. Из каждого я вытащу 1–3 главные мысли, а вы одним нажатием решите: «Беру» или «Мимо». Можно ответить своим мнением, текстом или голосом.\n\nЯ сам свяжу новые мысли со старыми, а по утрам буду возвращать то, что пора вспомнить.\n\nВеб-версия: войдите через кнопку «Войти через Telegram».",
  help: "Пришлите ссылку, текст, голосовое или перешлите пост, и я предложу из него мысли.\n\nПод каждой мыслью: «Беру», «Мимо» или «Моё мнение». Чтобы добавить мнение позже, ответьте на сообщение с мыслью.\n\n/ask вопрос — спросить свою базу, например: /ask что я знаю про онбординг?",
  askUsage: "Напишите вопрос после команды, например: /ask что я сохранял про поиск?",
  askUnavailable: "Вопросы к базе пока недоступны.",
  loginOk: "Готово, вы вошли. Вернитесь в браузер, страница откроется сама.",
  loginExpired: "Ссылка для входа устарела. Обновите страницу входа и нажмите кнопку ещё раз.",
  unsupported: "Пока я умею сохранять текст, ссылки, голосовые и посты из каналов.",
  failed: "Не получилось сохранить, попробуйте ещё раз через минуту.",
  duplicate: "Это сообщение уже сохранено.",
  duplicateLink: (title: string) => `Эта ссылка уже есть в базе: «${title}».`,
  links: (saved: number, known: number) =>
    [
      saved > 0
        ? `Сохранил ссылки по отдельности: ${saved}. Скоро добавлю к каждой краткое содержание и теги.`
        : "",
      known > 0 ? `Уже были в базе: ${known}.` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  amended: (title: string) => `Дополнил запись «${title}». Разберу её заново.`,
  edited: (title: string) => `Обновил запись «${title}». Разберу её заново.`,
  reminderDone: "✅ Готово",
  reminderHour: "⏰ Напомню через час",
  reminderDay: "📅 Напомню завтра в это же время",
  reminderGone: "Это напоминание уже закрыто.",
  thoughtKept: "✓ Взял",
  thoughtSkipped: "✕ Мимо",
  thoughtAskTake: "💬 Ответьте на это сообщение текстом или голосом, и я запишу ваше мнение.",
  thoughtGone: "Эта мысль уже удалена.",
  takeSaved: (title: string) => `💬 Записал ваше мнение к мысли «${title}».`,
  takeVoice: "Расшифрую голосовое и добавлю к мысли как ваше мнение.",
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
/** Callback data of the buttons under a proposed thought (sent by the worker). */
const THOUGHT_ACTION = /^th:(keep|skip|take):([0-9a-f-]{36})$/;

/** Plain text (no parse mode), so nothing in titles or answers needs escaping. */
export function formatAnswer({ answer, citations, topics = [] }: ChatAnswer): string {
  const parts = [answer];
  if (topics.length > 0) parts.push(`Из тем: ${topics.map((t) => `«${t.title}»`).join(", ")}`);
  if (citations.length > 0)
    parts.push(
      `Источники:\n${citations.map((c) => `[${c.n}] ${c.title}${c.url ? ` — ${c.url}` : ""}`).join("\n")}`,
    );
  return parts.join("\n\n");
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
      const replyTo = ctx.message.reply_to_message?.message_id;
      // A reply to a thought is the person's take on it.
      const thought = replyTo
        ? await findThoughtByTelegramMessage(db, user.id, replyTo)
        : undefined;
      if (thought) {
        const take = ctx.message.text?.trim();
        if (take) {
          await setThoughtTake(db, user.id, thought.id, take);
          logger.info({ thoughtId: thought.id, chars: take.length }, "thought take saved");
          await ctx.reply(TEXT.takeSaved(thought.title), {
            reply_parameters: { message_id: ctx.message.message_id },
          });
          return;
        }
        const capture = classifyMessage(ctx.message);
        if (capture?.type === "voice") {
          const { item } = await saveTelegramItem(db, user.id, {
            ...capture,
            telegramMessageId: ctx.message.message_id,
          });
          await setThoughtTakeItem(db, user.id, thought.id, item.id);
          logger.info({ thoughtId: thought.id, itemId: item.id }, "voice take queued");
          await queue(item);
          await ctx.reply(TEXT.takeVoice, {
            reply_parameters: { message_id: ctx.message.message_id },
          });
          return;
        }
      }
      // A text reply to a saved message (or to the bot's "saved") adds to that record.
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
      if (capture.type === "link") {
        const urls = linkUrls(ctx.message);
        if (urls.length > 1) {
          // Each link is its own record; the comment travels with every one of them.
          let saved = 0;
          let known = 0;
          for (const [i, sourceUrl] of urls.entries()) {
            if (await findItemBySourceUrl(db, user.id, sourceUrl)) {
              known += 1;
              continue;
            }
            const fields = { type: "link" as const, sourceUrl, rawText: capture.rawText };
            // The first link keeps the message id (webhook retries hit it); the link check covers the rest.
            const { item, created } =
              i === 0
                ? await saveTelegramItem(db, user.id, {
                    ...fields,
                    telegramMessageId: ctx.message.message_id,
                  })
                : { item: await createItem(db, user.id, fields), created: true };
            if (!created) {
              known += 1;
              continue;
            }
            saved += 1;
            await queue(item);
          }
          logger.info({ links: urls.length, saved, known }, "links captured");
          await ctx.reply(TEXT.links(saved, known), {
            reply_parameters: { message_id: ctx.message.message_id },
          });
          return;
        }
        const earlier = await findItemBySourceUrl(db, user.id, capture.sourceUrl);
        if (earlier && earlier.telegramMessageId !== ctx.message.message_id) {
          logger.info({ itemId: earlier.id }, "link already saved");
          await ctx.reply(TEXT.duplicateLink(titleOf(earlier)), {
            reply_parameters: { message_id: ctx.message.message_id },
          });
          return;
        }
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

  // Buttons under a proposed thought: keep, skip, or answer with my own take.
  dm.callbackQuery(THOUGHT_ACTION, async (ctx) => {
    const user = await currentUser(ctx, db);
    const [, action, thoughtId] = ctx.match;
    if (!action || !thoughtId) return;
    const thought = await decideThought(
      db,
      user.id,
      thoughtId,
      action === "skip" ? "dismissed" : "kept",
    );
    logger.info({ userId: user.id, thoughtId, action, ok: Boolean(thought) }, "thought button");
    const note = !thought
      ? TEXT.thoughtGone
      : action === "skip"
        ? TEXT.thoughtSkipped
        : action === "keep"
          ? TEXT.thoughtKept
          : TEXT.thoughtAskTake;
    await ctx.answerCallbackQuery({ text: action === "take" ? "Жду ваше мнение" : note });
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
