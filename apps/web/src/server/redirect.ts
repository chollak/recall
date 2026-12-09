/**
 * 303 to a path on this site, as a relative Location. Behind Tailscale Funnel the app sees
 * `localhost:3000` as its own host, so building an absolute URL from `req.url` sends people
 * to localhost; browsers resolve a relative Location against the address they really used.
 */
export function seeOther(path: string): Response {
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new Error(`seeOther needs a site path, got ${path}`);
  }
  return new Response(null, { status: 303, headers: { Location: path } });
}
