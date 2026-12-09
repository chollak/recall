import { redirect } from "next/navigation";

/** Questions now live in the one «Спросить» box; old links keep working. */
export default async function ChatPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const raw = (await searchParams).q;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, 300);
  redirect(q ? `/search?q=${encodeURIComponent(q)}&ask=1` : "/search");
}
