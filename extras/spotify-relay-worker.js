/* Optional: your own Spotify relay for a Fakeify site hosted on GitHub Pages.

   Why it exists: browsers refuse to let a website read Spotify's pages directly, and a static
   site has no server to do it instead. This tiny Cloudflare Worker (free plan is plenty) fetches
   the public Spotify embed page on the site's behalf and adds the header that lets the browser
   read it. It relays ONLY https://open.spotify.com/embed/playlist/<id> and /album/<id> — it is
   not a general-purpose proxy.

   Setup (about 5 minutes):
     1. dash.cloudflare.com → Workers & Pages → Create → Worker → paste this file → Deploy.
     2. Copy the worker URL (https://<name>.<you>.workers.dev).
     3. GitHub repo → Settings → Secrets and variables → Actions → Variables →
        New repository variable:  SPOTIFY_RELAY = that URL
     4. Re-run the "Deploy to GitHub Pages" workflow.

   The site calls it as  <worker-url>?url=<encoded Spotify embed URL>. */

const ALLOWED = /^https:\/\/open\.spotify\.com\/embed\/(playlist|album)\/[A-Za-z0-9]{10,40}$/;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS" };

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: CORS });

    const target = new URL(request.url).searchParams.get("url") || "";
    if (!ALLOWED.test(target)) {
      return new Response("Only Spotify playlist/album embed pages can be relayed.", { status: 400, headers: CORS });
    }

    const upstream = await fetch(target, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; FakeifyRelay/1.0)", "Accept-Language": "en-US,en;q=0.9" },
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { ...CORS, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" },
    });
  },
};
