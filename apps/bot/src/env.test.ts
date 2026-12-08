import { EnvError, parseEnv } from "@recall/core";
import { describe, expect, it } from "vitest";
import { botEnvSchema } from "./env";

const base = {
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  TELEGRAM_BOT_TOKEN: "1:abc",
  OPENAI_API_KEY: "sk-test",
};

describe("bot env", () => {
  it("long-polls by default on port 3001", () => {
    const env = parseEnv(botEnvSchema, base);
    expect(env.BOT_WEBHOOK_URL).toBeUndefined();
    expect(env.BOT_PORT).toBe(3001);
  });

  it("requires a secret in webhook mode", () => {
    expect(() =>
      parseEnv(botEnvSchema, { ...base, BOT_WEBHOOK_URL: "https://recall.example/telegram" }),
    ).toThrow(EnvError);
    const env = parseEnv(botEnvSchema, {
      ...base,
      BOT_WEBHOOK_URL: "https://recall.example/telegram",
      TELEGRAM_WEBHOOK_SECRET: "a-long-random-secret",
    });
    expect(env.TELEGRAM_WEBHOOK_SECRET).toBe("a-long-random-secret");
  });

  it("rejects a plain-http webhook URL", () => {
    expect(() =>
      parseEnv(botEnvSchema, {
        ...base,
        BOT_WEBHOOK_URL: "http://recall.example/telegram",
        TELEGRAM_WEBHOOK_SECRET: "a-long-random-secret",
      }),
    ).toThrow(EnvError);
  });
});
