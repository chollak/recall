import { schema } from "@recall/db";
import { describe, expect, it } from "vitest";
import {
  displayTitle,
  domainOf,
  KIND_LABEL,
  PARA_LABEL,
  relatedReason,
  statusLabel,
} from "./item-view";

describe("item view helpers", () => {
  it("shows a bare domain for http(s) links only", () => {
    expect(domainOf("https://www.habr.com/ru/articles/1")).toBe("habr.com");
    expect(domainOf("javascript:alert(1)")).toBeNull();
    expect(domainOf("not a url")).toBeNull();
    expect(domainOf(null)).toBeNull();
  });

  it("speaks human about status", () => {
    expect(statusLabel({ status: "ready", type: "link" })).toBeNull();
    expect(statusLabel({ status: "new", type: "voice" })).toBe("ждёт расшифровки");
    expect(statusLabel({ status: "failed", type: "note" })).toBe("не удалось разобрать");
  });

  it("falls back from title to text to url", () => {
    expect(displayTitle({ title: null, rawText: "  мысль ", sourceUrl: null })).toBe("мысль");
    expect(displayTitle({ title: null, rawText: null, sourceUrl: "https://x.dev" })).toBe(
      "https://x.dev",
    );
  });
});

describe("folder and kind labels", () => {
  it("name every PARA folder and kind the schema allows", () => {
    expect(Object.keys(PARA_LABEL)).toEqual([...schema.paraEnum.enumValues]);
    expect(Object.keys(KIND_LABEL)).toEqual([...schema.itemKindEnum.enumValues]);
  });
});

describe("relatedReason", () => {
  it("names shared tags, otherwise says it is close in meaning", () => {
    expect(relatedReason(["деньги", "бот"], ["бот", "деньги", "идеи"])).toBe(
      "общие теги: #бот #деньги",
    );
    expect(relatedReason(["деньги"], ["идеи"])).toBe("похоже по смыслу");
  });
});
