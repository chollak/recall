import { sql } from "drizzle-orm";
import { checkHealth } from "@/server/health";
import { getDb, getLogger } from "@/server/runtime";

export const dynamic = "force-dynamic";

/** Probe for the Better Stack uptime monitor: 200 when healthy, 503 when the database is down. */
export async function GET() {
  const report = await checkHealth(() => getDb().db.execute(sql`select 1`));
  if (report.status !== "ok") getLogger().warn({ checks: report.checks }, "health check degraded");
  return Response.json(report, { status: report.status === "ok" ? 200 : 503 });
}
