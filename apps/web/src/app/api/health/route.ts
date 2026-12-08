export const dynamic = "force-dynamic";

/** Liveness probe for the uptime monitor. Database check is added with observability (T3). */
export function GET() {
  return Response.json({ status: "ok", time: new Date().toISOString() });
}
