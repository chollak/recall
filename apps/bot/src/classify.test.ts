import type { Message } from "grammy/types";
import { describe, expect, it } from "vitest";
import { classifyMessage, linkUrls, normalizeUrl } from "./classify";

const msg = (m: Partial<Message>) => ({ message_id: 1, date: 0, ...m }) as Message;

describe("classifyMessage", () => {
  it("treats a URL with a short comment as a link", () => {
    const text = "почитать позже example.com/a";
    expect(
      classifyMessage(msg({ text, entities: [{ type: "url", offset: 15, length: 13 }] })),
    ).toEqual({ type: "link", sourceUrl: "https://example.com/a", rawText: "почитать позже" });
  });

  it("uses the target of a hidden text link", () => {
    expect(
      classifyMessage(
        msg({
          text: "статья",
          entities: [{ type: "text_link", offset: 0, length: 6, url: "https://x.dev/p" }],
        }),
      ),
    ).toEqual({ type: "link", sourceUrl: "https://x.dev/p", rawText: "статья" });
  });

  it("keeps long text with a link as a note", () => {
    const text = `${"длинная мысль ".repeat(30)}https://x.dev`;
    const offset = text.indexOf("https");
    const result = classifyMessage(msg({ text, entities: [{ type: "url", offset, length: 13 }] }));
    expect(result).toMatchObject({ type: "note" });
  });

  it("counts entity offsets in UTF-16 units, so emoji don't shift the URL", () => {
    const text = "🔥 https://x.dev/a";
    expect(
      classifyMessage(msg({ text, entities: [{ type: "url", offset: 3, length: 15 }] })),
    ).toMatchObject({ sourceUrl: "https://x.dev/a", rawText: "🔥" });
  });

  it("maps a forwarded channel post to its public link", () => {
    expect(
      classifyMessage(
        msg({
          text: "новость",
          forward_origin: {
            type: "channel",
            date: 0,
            message_id: 77,
            chat: { id: -100, type: "channel", title: "Канал", username: "chan" },
          },
        }),
      ),
    ).toEqual({
      type: "telegram_post",
      rawText: "новость",
      sourceUrl: "https://t.me/chan/77",
      title: "Канал",
    });
  });

  it("saves forwards from people and groups as posts, not as the user's own notes", () => {
    const fromUser = classifyMessage(
      msg({
        text: "Богатство — это баланс доходов и расходов https://example.com/a",
        entities: [{ type: "url", offset: 42, length: 21 }],
        forward_origin: {
          type: "user",
          date: 0,
          sender_user: { id: 5, is_bot: false, first_name: "Азиз", last_name: "Каримов" },
        },
      }),
    );
    expect(fromUser).toEqual({
      type: "telegram_post",
      rawText: "Богатство — это баланс доходов и расходов https://example.com/a",
      sourceUrl: "https://example.com/a",
      title: "Азиз Каримов",
    });
    expect(
      classifyMessage(
        msg({
          text: "текст",
          forward_origin: { type: "hidden_user", date: 0, sender_user_name: "Аноним" },
        }),
      ),
    ).toMatchObject({ type: "telegram_post", title: "Аноним" });
    expect(
      classifyMessage(
        msg({
          caption: "из группы",
          forward_origin: {
            type: "chat",
            date: 0,
            sender_chat: { id: -7, type: "supergroup", title: "Простые финансы" },
          },
        }),
      ),
    ).toMatchObject({ type: "telegram_post", title: "Простые финансы", rawText: "из группы" });
    expect(
      classifyMessage(
        msg({ forward_origin: { type: "hidden_user", date: 0, sender_user_name: "x" } }),
      ),
    ).toBeNull();
  });

  it("saves voice and audio with duration", () => {
    expect(
      classifyMessage(msg({ audio: { file_id: "a", file_unique_id: "u", duration: 90 } })),
    ).toEqual({ type: "voice", telegramFileId: "a", mediaDurationSec: 90 });
  });

  it("returns null for empty text and unsupported media", () => {
    expect(classifyMessage(msg({ text: "   " }))).toBeNull();
    expect(classifyMessage(msg({ photo: [] }))).toBeNull();
  });
});

describe("linkUrls", () => {
  it("lists every link once, in order", () => {
    const text = "a.dev/x b.dev c.dev/x#top a.dev/x/";
    const entities = ["a.dev/x", "b.dev", "c.dev/x#top", "a.dev/x/"].map((u) => ({
      type: "url" as const,
      offset: text.indexOf(u),
      length: u.length,
    }));
    expect(linkUrls(msg({ text, entities }))).toEqual([
      "https://a.dev/x",
      "https://b.dev/",
      "https://c.dev/x",
    ]);
  });
});

describe("normalizeUrl", () => {
  it("drops fragments, tracking and trailing slashes", () => {
    expect(normalizeUrl("https://x.dev/a/?utm_source=tg&id=2#h")).toBe("https://x.dev/a?id=2");
    expect(normalizeUrl("https://impeccable.style/")).toBe("https://impeccable.style/");
  });
});
