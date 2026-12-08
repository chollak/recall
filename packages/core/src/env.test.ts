import { describe, expect, it } from "vitest";
import { EnvError, envSchema, parseEnv } from "./env";

const dbOnly = envSchema.pick({ NODE_ENV: true, DATABASE_URL: true });

describe("parseEnv", () => {
  it("returns typed values and applies defaults", () => {
    const env = parseEnv(dbOnly, { DATABASE_URL: "postgres://u:p@localhost:5432/db" });
    expect(env).toEqual({
      NODE_ENV: "development",
      DATABASE_URL: "postgres://u:p@localhost:5432/db",
    });
  });

  it("lists every invalid key in one error", () => {
    expect(() => parseEnv(dbOnly, { NODE_ENV: "staging" })).toThrowError(EnvError);
    expect(() => parseEnv(dbOnly, { NODE_ENV: "staging" })).toThrowError(
      /NODE_ENV[\s\S]*DATABASE_URL/,
    );
  });
});
