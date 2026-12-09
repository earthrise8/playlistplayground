/* Music lookups that run entirely in the visitor's browser (the site has no server).

   - searchSongs(): Apple's public music catalogue. It allows cross-origin requests, so the
     browser can call it directly.
   - importFromSpotify(): Spotify's public embed page lists a playlist's songs, but Spotify does
     NOT allow other websites to read it from a browser. A relay has to fetch the page for us:
       1. NEXT_PUBLIC_SPOTIFY_RELAY, if the site owner set one up (see extras/spotify-relay-worker.js)
       2. a free public relay (allorigins) as a best-effort fallback — it is often down or busy,
          so failures here are expected and the UI offers "Paste list" instead. */

import type { NewTrack } from "@/lib/store";

export type SearchHit = {
  title: string;
  artist: string;
  album: string;
  coverUrl: string | null;
  previewUrl: string | null;
  durationMs: number | null;
};

type CatalogueResult = {
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  previewUrl?: string;
  trackTimeMillis?: number;
};

/** Throws when the catalogue can't be reached (offline, or rate-limited at roughly 20 lookups a minute). */
export async function searchSongs(query: string, limit = 30): Promise<SearchHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=${limit}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Music catalogue returned ${res.status}`);
  const data = (await res.json()) as { results?: CatalogueResult[] };
  return (data.results ?? [])
    .filter((r) => r.trackName)
    .map((r) => ({
      title: r.trackName as string,
      artist: r.artistName || "Unknown artist",
      album: r.collectionName || "",
      coverUrl: r.artworkUrl100 ? r.artworkUrl100.replace("100x100bb", "300x300bb") : null,
      previewUrl: r.previewUrl || null,
      durationMs: r.trackTimeMillis || null,
    }));
}

/* ------------------------------------------------------------------ Spotify */

export type SpotifyImport = {
  name: string;
  coverUrl: string | null;
  /** canonical https://open.spotify.com/... link (never the raw text the visitor typed) */
  url: string;
  tracks: NewTrack[];
};

type SpotifyLink = { kind: "playlist" | "album"; id: string };

export function parseSpotifyLink(input: string): SpotifyLink | null {
  const s = input.trim();
  let m = s.match(/^spotify:(playlist|album):([A-Za-z0-9]{10,40})$/i);
  if (!m) m = s.match(/^(?:https?:\/\/)?open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?(playlist|album)\/([A-Za-z0-9]{10,40})(?:[/?#].*)?$/i);
  if (m) return { kind: m[1].toLowerCase() as SpotifyLink["kind"], id: m[2] };
  if (/^[A-Za-z0-9]{15,30}$/.test(s)) return { kind: "playlist", id: s };
  return null;
}

type EmbedTrack = {
  uri?: string;
  title?: string;
  subtitle?: string;
  duration?: number;
  audioPreview?: { url?: string } | null;
};
type EmbedEntity = {
  name?: string;
  title?: string;
  coverArt?: { sources?: { url?: string; width?: number | null }[] } | null;
  visualIdentity?: { image?: { url?: string; maxWidth?: number }[] } | null;
  trackList?: EmbedTrack[];
};

/** undefined = this isn't a Spotify embed page (relay error); null = Spotify page without a playlist in it. */
function extractEntity(html: string): EmbedEntity | null | undefined {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return undefined;
  try {
    const data = JSON.parse(m[1]) as { props?: { pageProps?: { state?: { data?: { entity?: EmbedEntity } } } } };
    return data?.props?.pageProps?.state?.data?.entity ?? null;
  } catch {
    return undefined;
  }
}

function pickCover(entity: EmbedEntity): string | null {
  const art = (entity.coverArt?.sources ?? []).slice().sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url;
  if (art) return art;
  return (entity.visualIdentity?.image ?? []).slice().sort((a, b) => (b.maxWidth || 0) - (a.maxWidth || 0))[0]?.url || null;
}

type Relay = { attempts: number; build: (target: string) => string };

function relays(): Relay[] {
  const list: Relay[] = [];
  const own = (process.env.NEXT_PUBLIC_SPOTIFY_RELAY || "").trim();
  if (own) {
    list.push({
      attempts: 1,
      build: (target) =>
        own.includes("{url}")
          ? own.replace("{url}", encodeURIComponent(target))
          : `${own}${own.includes("?") ? "&" : "?"}url=${encodeURIComponent(target)}`,
    });
  }
  /* the public relay regularly fails once and then answers, so it gets a second try */
  list.push({ attempts: 2, build: (target) => `https://api.allorigins.win/raw?url=${encodeURIComponent(target)}` });
  return list;
}

async function fetchPage(url: string, timeoutMs: number): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    /* the body is read whatever the status: Spotify's "not found" page is still a Spotify page */
    const res = await fetch(url, { signal: ctrl.signal });
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/** Throws an Error whose message is written for the visitor. */
export async function importFromSpotify(input: string): Promise<SpotifyImport> {
  const link = parseSpotifyLink(input);
  if (!link) {
    throw new Error("That doesn't look like a Spotify playlist link. Paste one like https://open.spotify.com/playlist/… (album links work too).");
  }
  const target = `https://open.spotify.com/embed/${link.kind}/${link.id}`;

  for (const relay of relays()) {
    for (let attempt = 0; attempt < relay.attempts; attempt++) {
      let html: string;
      try {
        html = await fetchPage(relay.build(target), 10000);
      } catch {
        continue;
      }
      const entity = extractEntity(html);
      if (entity === undefined) continue;
      if (entity === null) {
        throw new Error(`Spotify didn't return that ${link.kind} — it may be private, deleted, or the link is wrong. Set it to Public in Spotify and try again.`);
      }

      const cover = pickCover(entity);
      const tracks: NewTrack[] = (entity.trackList ?? [])
        .filter((t) => t && t.title)
        .map((t) => ({
          title: String(t.title),
          artist: String(t.subtitle || "Unknown artist").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim(),
          album: link.kind === "album" ? String(entity.name || "") : "",
          coverUrl: cover,
          previewUrl: t.audioPreview?.url || null,
          durationMs: typeof t.duration === "number" ? t.duration : null,
          spotifyId: (t.uri || "").split(":").pop() || null,
          source: "spotify",
        }));
      if (!tracks.length) {
        throw new Error(`Spotify returned that ${link.kind} with no songs in it (it may be empty, or a podcast/show).`);
      }
      return {
        name: String(entity.name || entity.title || "Imported from Spotify"),
        coverUrl: cover,
        url: `https://open.spotify.com/${link.kind}/${link.id}`,
        tracks,
      };
    }
  }

  throw new Error(
    "Couldn't reach Spotify from this site. It has no server of its own, so playlist links are fetched through a relay service, and that relay isn't answering right now. Try again in a minute, or use Paste-list."
  );
}
