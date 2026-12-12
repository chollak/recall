import { topicsToMarkdown, zipFiles } from "@recall/core/topic-export";
import { listTopicsForExport } from "@recall/db";
import { newRequestId } from "@recall/observability";
import { seeOther } from "@/server/redirect";
import { getDb, getLogger } from "@/server/runtime";
import { getCurrentUser } from "@/server/session";

export const dynamic = "force-dynamic";

/** Downloads the topic pages as a zip of Markdown files for an Obsidian vault. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return seeOther("/login");
  const { pages, sources } = await listTopicsForExport(getDb().db, user.id);
  const files = topicsToMarkdown(pages, sources);
  getLogger().info(
    { request_id: newRequestId(), user_id: user.id, pages: files.length },
    "topics exported",
  );
  const day = new Date().toISOString().slice(0, 10);
  return new Response(Buffer.from(zipFiles(files)), {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="recall-topics-${day}.zip"`,
      "cache-control": "no-store",
    },
  });
}
