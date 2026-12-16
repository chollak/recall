import { describe, expect, it } from "vitest";
import { EnvError, envSchema, goJobs, parseEnv } from "./env";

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

  it("treats empty values as unset, like a fresh copy of .env.example", () => {
    const withOptional = envSchema.pick({ DATABASE_URL: true, BETTERSTACK_SOURCE_TOKEN: true });
    const env = parseEnv(withOptional, {
      DATABASE_URL: "postgres://u:p@localhost:5432/db",
      BETTERSTACK_SOURCE_TOKEN: "",
    });
    expect(env.BETTERSTACK_SOURCE_TOKEN).toBeUndefined();
    expect(() => parseEnv(withOptional, { DATABASE_URL: "" })).toThrowError(/DATABASE_URL/);
  });
});

describe("goJobs", () => {
  it("reads a comma list and ignores blanks", () => {
    expect([...goJobs(" reminders, ,brief ")]).toEqual(["reminders", "brief"]);
    expect(goJobs(undefined).size).toBe(0);
  });
});
