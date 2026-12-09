import { exportUserData } from "@recall/db";
import { newRequestId } from "@recall/observability";
import { seeOther } from "@/server/redirect";
import { getDb, getLogger } from "@/server/runtime";
import { getCurrentUser } from "@/server/session";

export const dynamic = "force-dynamic";

/** Downloads everything the signed-in user saved as one JSON file. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return seeOther("/login");
  const data = await exportUserData(getDb().db, user.id);
  getLogger().info(
    { request_id: newRequestId(), user_id: user.id, items: data.items.length },
    "data exported",
  );
  const day = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="recall-${day}.json"`,
      "cache-control": "no-store",
    },
  });
}
