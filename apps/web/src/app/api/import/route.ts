import { parseImportFile } from "@recall/core/import";
import { importItems } from "@recall/db";
import { newRequestId } from "@recall/observability";
import { seeOther } from "@/server/redirect";
import { getDb, getLogger } from "@/server/runtime";
import { getCurrentUser } from "@/server/session";

export const dynamic = "force-dynamic";

/** Bookmarks HTML and Telegram JSON exports are a few MB; this leaves room and stops abuse. */
const MAX_BYTES = 20 * 1024 * 1024;

const back = (query: string) => seeOther(`/import?${query}`);

/** Upload from the import page: parses the file and saves its items for the worker. */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return seeOther("/login");
  const file = (await req.formData()).get("file");
  if (!(file instanceof File) || file.size === 0) return back("error=empty");
  if (file.size > MAX_BYTES) return back("error=size");

  const logger = getLogger().child({ request_id: newRequestId(), user_id: user.id });
  let parsed: ReturnType<typeof parseImportFile>;
  try {
    parsed = parseImportFile(await file.text());
  } catch (err) {
    logger.info({ err, bytes: file.size }, "import file not recognised");
    return back("error=format");
  }
  if (parsed.length === 0) return back("error=nothing");
  const { created, skipped } = await importItems(getDb().db, user.id, parsed);
  logger.info({ created, skipped }, "import saved");
  return back(`created=${created}&skipped=${skipped}`);
}
