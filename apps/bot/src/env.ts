import { envSchema } from "@recall/core";
import { z } from "zod";

/**
 * With BOT_WEBHOOK_URL set the bot serves a webhook (production); without it, it
 * long-polls, which is all local development needs.
 */
export const botEnvSchema = envSchema
  .pick({
    NODE_ENV: true,
    DATABASE_URL: true,
    TELEGRAM_BOT_TOKEN: true,
    OPENAI_API_KEY: true,
    BETTERSTACK_SOURCE_TOKEN: true,
    BETTERSTACK_INGESTING_HOST: true,
    GO_JOBS: true,
  })
  .extend({
    TELEGRAM_WEBHOOK_SECRET: envSchema.shape.TELEGRAM_WEBHOOK_SECRET.optional(),
    BOT_WEBHOOK_URL: z.url({ protocol: /^https$/ }).optional(),
    BOT_PORT: z.coerce.number().int().positive().default(3001),
  })
  .refine((env) => !env.BOT_WEBHOOK_URL || env.TELEGRAM_WEBHOOK_SECRET, {
    message: "TELEGRAM_WEBHOOK_SECRET is required when BOT_WEBHOOK_URL is set",
    path: ["TELEGRAM_WEBHOOK_SECRET"],
  });

export type BotEnv = z.infer<typeof botEnvSchema>;
