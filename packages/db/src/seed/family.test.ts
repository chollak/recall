import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadPeopleGraph } from "../repositories/contacts";
import { upsertTelegramUser } from "../repositories/users";
import { people } from "../schema";
import { createTestDb, type TestDb } from "../testing/test-db";
import { removeDemoFamily, seedDemoFamily } from "./family";

let handle: TestDb;
let userId: string;

beforeAll(async () => {
  handle = await createTestDb();
  userId = (await upsertTelegramUser(handle.db, { telegramId: 77 })).id;
}, 30_000);

afterAll(async () => {
  await handle.close();
});

describe("demo family", () => {
  it("adds tagged relatives with ties, re-runs cleanly and removes only itself", async () => {
    await handle.db.insert(people).values({ userId, name: "Настоящий друг" });
    expect(await seedDemoFamily(handle.db, userId)).toBe(14);
    await seedDemoFamily(handle.db, userId);
    let graph = await loadPeopleGraph(handle.db, userId);
    expect(graph.nodes).toHaveLength(15);
    expect(graph.edges).toHaveLength(9);
    await removeDemoFamily(handle.db, userId);
    graph = await loadPeopleGraph(handle.db, userId);
    expect(graph.nodes.map((n) => n.name)).toEqual(["Настоящий друг"]);
    expect(graph.edges).toHaveLength(0);
  });
});
