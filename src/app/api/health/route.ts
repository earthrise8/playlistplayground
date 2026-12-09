/* Liveness check for server-based hosts/previews. The app has no server-side dependencies
   (playlists live in the visitor's browser), so "the process answers" is all there is to check.
   force-static keeps this route compatible with the static export used for GitHub Pages. */
export const dynamic = "force-static";

export function GET() {
  return Response.json({ ok: true });
}
