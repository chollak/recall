import { desc } from "drizzle-orm";
import { createDb } from "../client";
import { users } from "../schema";
import { removeDemoData, seedDemoData } from "./seed";

/**
 * `pnpm db:seed` fills the most recently created user (the one who logged in) with demo data.
 * `pnpm db:seed --reset` only removes it. Never run against production.
 */
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
if (process.env.NODE_ENV === "production")
  throw new Error("refusing to seed a production database");

const { db, close } = createDb(url, { max: 1 });
try {
  const [user] = await db.select().from(users).orderBy(desc(users.createdAt)).limit(1);
  if (!user) throw new Error("no users yet: send /start to the bot first");
  if (process.argv.includes("--reset")) {
    await removeDemoData(db, user.id);
    process.stdout.write(`[seed] demo data removed for ${user.displayName ?? user.id}\n`);
  } else {
    const result = await seedDemoData(db, user.id);
    process.stdout.write(`[seed] ${JSON.stringify(result)} for ${user.displayName ?? user.id}\n`);
  }
} finally {
  await close();
}
