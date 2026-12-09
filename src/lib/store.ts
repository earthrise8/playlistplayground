/* On-device storage for Fakeify.

   Everything lives in the visitor's own browser (IndexedDB). There is no server and no
   account, so:
   - playlists are only visible in the browser they were made in,
   - clearing site data (or using another browser/device) starts again from the starter content,
   - exportBackup()/importBackup() are the way to move or safeguard playlists.

   If the browser refuses storage altogether (some private windows), we fall back to memory
   so the app still works for the session; getStorageMode() lets the UI warn about it. */

export type Playlist = {
  id: string;
  name: string;
  description: string;
  coverUrl: string | null;
  spotifyUrl: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PlaylistSummary = Playlist & { trackCount: number; totalMs: number };

export type Track = {
  id: string;
  playlistId: string;
  title: string;
  artist: string;
  album: string;
  coverUrl: string | null;
  previewUrl: string | null;
  durationMs: number | null;
  notion: string;
  notionOpen: boolean;
  source: string;
  spotifyId: string | null;
  orderIndex: number;
  createdAt: string;
};

export type NewTrack = {
  title: string;
  artist?: string | null;
  album?: string | null;
  coverUrl?: string | null;
  previewUrl?: string | null;
  durationMs?: number | null;
  notion?: string | null;
  notionOpen?: boolean;
  source?: string | null;
  spotifyId?: string | null;
};

export type PlaylistPatch = Partial<Pick<Playlist, "name" | "description" | "coverUrl" | "spotifyUrl">>;
export type TrackPatch = Partial<
  Pick<Track, "title" | "artist" | "album" | "coverUrl" | "previewUrl" | "durationMs" | "notion" | "notionOpen">
>;

export type BackupTrack = Omit<Track, "id" | "playlistId" | "orderIndex" | "createdAt">;
export type BackupPlaylist = Pick<Playlist, "name" | "description" | "coverUrl" | "spotifyUrl"> & { tracks: BackupTrack[] };
export type Backup = { app: "fakeify"; version: 1; exportedAt: string; playlists: BackupPlaylist[] };

export class BackupFormatError extends Error {
  constructor(message = "This file is not a Fakeify backup") {
    super(message);
    this.name = "BackupFormatError";
  }
}

/* ------------------------------------------------------------------ backend */

const DB_NAME = "fakeify";
const DB_VERSION = 1;
type StoreName = "playlists" | "tracks";

type Memory = { playlists: Map<string, Playlist>; tracks: Map<string, Track>; meta: Map<string, unknown> };
let memory: Memory | null = null;
let dbPromise: Promise<IDBDatabase | null> | null = null;

/** Resolves to the database, or null when the browser blocks storage (memory mode). */
function open(): Promise<IDBDatabase | null> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      const fallbackToMemory = () => {
        memory = { playlists: new Map(), tracks: new Map(), meta: new Map() };
        resolve(null);
      };
      try {
        if (typeof indexedDB === "undefined") return fallbackToMemory();
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("playlists")) db.createObjectStore("playlists", { keyPath: "id" });
          if (!db.objectStoreNames.contains("tracks")) {
            db.createObjectStore("tracks", { keyPath: "id" }).createIndex("playlistId", "playlistId");
          }
          if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => fallbackToMemory();
        req.onblocked = () => fallbackToMemory();
      } catch {
        fallbackToMemory();
      }
    });
  }
  return dbPromise;
}

export function getStorageMode(): "device" | "memory" {
  return memory ? "memory" : "device";
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not read from this device"));
  });
}

async function readAll<T extends Playlist | Track>(store: StoreName): Promise<T[]> {
  const db = await open();
  if (!db) {
    const rows = memory![store] as Map<string, Playlist | Track>;
    return Array.from(rows.values(), (v) => ({ ...v })) as T[];
  }
  return request(db.transaction(store, "readonly").objectStore(store).getAll() as IDBRequest<T[]>);
}

async function readOne<T extends Playlist | Track>(store: StoreName, key: string): Promise<T | undefined> {
  const db = await open();
  if (!db) {
    const v = memory![store].get(key);
    return v ? ({ ...v } as T) : undefined;
  }
  return request(db.transaction(store, "readonly").objectStore(store).get(key) as IDBRequest<T | undefined>);
}

const byOrder = (a: Track, b: Track) => a.orderIndex - b.orderIndex || a.createdAt.localeCompare(b.createdAt);

async function readTracksOf(playlistId: string): Promise<Track[]> {
  const db = await open();
  const list = db
    ? await request(
        db.transaction("tracks", "readonly").objectStore("tracks").index("playlistId").getAll(playlistId) as IDBRequest<Track[]>
      )
    : Array.from(memory!.tracks.values())
        .filter((t) => t.playlistId === playlistId)
        .map((t) => ({ ...t }));
  return list.sort(byOrder);
}

async function readMeta(key: string): Promise<unknown> {
  const db = await open();
  if (!db) return memory!.meta.get(key);
  return request(db.transaction("meta", "readonly").objectStore("meta").get(key));
}

type Op =
  | { put: "playlists"; value: Playlist }
  | { put: "tracks"; value: Track }
  | { del: StoreName; key: string }
  | { meta: string; value: unknown };

/** Applies every op in ONE transaction: either all of them are saved or none are. */
async function commit(ops: Op[]): Promise<void> {
  if (!ops.length) return;
  const db = await open();
  if (!db) {
    for (const op of ops) {
      if ("put" in op) {
        if (op.put === "playlists") memory!.playlists.set(op.value.id, { ...op.value });
        else memory!.tracks.set(op.value.id, { ...op.value });
      } else if ("del" in op) memory![op.del].delete(op.key);
      else memory!.meta.set(op.meta, op.value);
    }
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["playlists", "tracks", "meta"], "readwrite");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not save to this device"));
    tx.onabort = () => reject(tx.error ?? new Error("Could not save to this device"));
    for (const op of ops) {
      if ("put" in op) tx.objectStore(op.put).put(op.value);
      else if ("del" in op) tx.objectStore(op.del).delete(op.key);
      else tx.objectStore("meta").put(op.value, op.meta);
    }
  });
}

/* Ask the browser not to evict our data under storage pressure. Only called once the visitor
   has saved something of their own, because some browsers show a permission prompt for it. */
let askedPersistence = false;
function requestPersistence() {
  if (askedPersistence || memory) return;
  askedPersistence = true;
  try {
    void navigator.storage?.persist?.().catch(() => {});
  } catch {
    /* not supported — nothing to do */
  }
}

function uid(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  /* randomUUID is missing on non-HTTPS origins */
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const now = () => new Date().toISOString();

/* ------------------------------------------------------------------ playlists */

export async function listPlaylists(): Promise<PlaylistSummary[]> {
  const [playlists, tracks] = await Promise.all([readAll<Playlist>("playlists"), readAll<Track>("tracks")]);
  const totals = new Map<string, { count: number; ms: number }>();
  for (const t of tracks) {
    const agg = totals.get(t.playlistId) ?? { count: 0, ms: 0 };
    agg.count += 1;
    agg.ms += t.durationMs || 0;
    totals.set(t.playlistId, agg);
  }
  return playlists
    .map((p) => ({ ...p, trackCount: totals.get(p.id)?.count ?? 0, totalMs: totals.get(p.id)?.ms ?? 0 }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getPlaylist(id: string): Promise<{ playlist: Playlist; tracks: Track[] } | null> {
  const playlist = await readOne<Playlist>("playlists", id);
  if (!playlist) return null;
  return { playlist, tracks: await readTracksOf(id) };
}

export async function createPlaylist(
  input: { name?: string; description?: string; coverUrl?: string | null; spotifyUrl?: string | null } = {}
): Promise<Playlist> {
  const stamp = now();
  const playlist: Playlist = {
    id: uid(),
    name: (input.name || "").trim() || "Untitled playlist",
    description: input.description || "",
    coverUrl: input.coverUrl || null,
    spotifyUrl: input.spotifyUrl || null,
    createdAt: stamp,
    updatedAt: stamp,
  };
  await commit([{ put: "playlists", value: playlist }]);
  requestPersistence();
  return playlist;
}

export async function updatePlaylist(id: string, patch: PlaylistPatch): Promise<Playlist | null> {
  const current = await readOne<Playlist>("playlists", id);
  if (!current) return null;
  const next: Playlist = { ...current, updatedAt: now() };
  if (typeof patch.name === "string" && patch.name.trim()) next.name = patch.name.trim();
  if (typeof patch.description === "string") next.description = patch.description;
  if ("coverUrl" in patch) next.coverUrl = patch.coverUrl || null;
  if ("spotifyUrl" in patch) next.spotifyUrl = patch.spotifyUrl || null;
  await commit([{ put: "playlists", value: next }]);
  requestPersistence();
  return next;
}

export async function deletePlaylist(id: string): Promise<true> {
  const tracks = await readTracksOf(id);
  await commit([{ del: "playlists", key: id }, ...tracks.map((t) => ({ del: "tracks" as const, key: t.id }))]);
  return true;
}

/* ------------------------------------------------------------------ tracks */

function buildTrack(playlistId: string, input: NewTrack, orderIndex: number, createdAt: string): Track | null {
  const title = String(input.title ?? "").trim();
  if (!title) return null;
  const ms = Number(input.durationMs);
  return {
    id: uid(),
    playlistId,
    title,
    artist: String(input.artist ?? "").trim() || "Unknown artist",
    album: String(input.album ?? ""),
    coverUrl: input.coverUrl || null,
    previewUrl: String(input.previewUrl ?? "").trim() || null,
    durationMs: Number.isFinite(ms) && ms > 0 ? Math.round(ms) : null,
    notion: String(input.notion ?? ""),
    notionOpen: !!input.notionOpen,
    source: String(input.source ?? "") || "manual",
    spotifyId: input.spotifyId || null,
    orderIndex,
    createdAt,
  };
}

/** Appends songs to a playlist (entries without a title are skipped). Returns what was added. */
export async function addTracks(playlistId: string, inputs: NewTrack[]): Promise<Track[]> {
  const playlist = await readOne<Playlist>("playlists", playlistId);
  if (!playlist) throw new Error("That playlist no longer exists on this device");
  const existing = await readTracksOf(playlistId);
  let index = existing.reduce((max, t) => Math.max(max, t.orderIndex), -1) + 1;
  const stamp = now();
  const built: Track[] = [];
  for (const input of inputs) {
    const track = buildTrack(playlistId, input, index, stamp);
    if (track) {
      built.push(track);
      index += 1;
    }
  }
  if (!built.length) return [];
  await commit([
    ...built.map((value) => ({ put: "tracks" as const, value })),
    { put: "playlists", value: { ...playlist, updatedAt: stamp } },
  ]);
  requestPersistence();
  return built;
}

function applyTrackPatch(track: Track, patch: TrackPatch): Track {
  const next = { ...track };
  if (typeof patch.title === "string" && patch.title.trim()) next.title = patch.title.trim();
  if (typeof patch.artist === "string") next.artist = patch.artist;
  if (typeof patch.album === "string") next.album = patch.album;
  if ("coverUrl" in patch) next.coverUrl = patch.coverUrl || null;
  if ("previewUrl" in patch) next.previewUrl = (patch.previewUrl || "").trim() || null;
  if ("durationMs" in patch) next.durationMs = patch.durationMs ? Number(patch.durationMs) : null;
  if (typeof patch.notion === "string") next.notion = patch.notion;
  if (typeof patch.notionOpen === "boolean") next.notionOpen = patch.notionOpen;
  return next;
}

export async function updateTrack(id: string, patch: TrackPatch): Promise<Track | null> {
  const current = await readOne<Track>("tracks", id);
  if (!current) return null;
  const next = applyTrackPatch(current, patch);
  await commit([{ put: "tracks", value: next }]);
  if ("notion" in patch) requestPersistence();
  return next;
}

/** Expand or collapse the notion of many songs at once. */
export async function setNotionOpen(ids: string[], open: boolean): Promise<true> {
  const wanted = new Set(ids);
  const all = await readAll<Track>("tracks");
  await commit(
    all
      .filter((t) => wanted.has(t.id) && t.notionOpen !== open)
      .map((t) => ({ put: "tracks" as const, value: { ...t, notionOpen: open } }))
  );
  return true;
}

export async function deleteTrack(id: string): Promise<true> {
  await commit([{ del: "tracks", key: id }]);
  return true;
}

/** Stores the given order (ids in display order) for the songs of one playlist. */
export async function reorderTracks(ids: string[]): Promise<true> {
  const position = new Map(ids.map((id, i) => [id, i] as const));
  const all = await readAll<Track>("tracks");
  const ops: Op[] = [];
  for (const t of all) {
    const i = position.get(t.id);
    if (i !== undefined && t.orderIndex !== i) ops.push({ put: "tracks", value: { ...t, orderIndex: i } });
  }
  await commit(ops);
  return true;
}

/* ------------------------------------------------------------------ backup / starter content */

export async function exportBackup(): Promise<Backup> {
  const playlists: BackupPlaylist[] = [];
  for (const p of await listPlaylists()) {
    const tracks = await readTracksOf(p.id);
    playlists.push({
      name: p.name,
      description: p.description,
      coverUrl: p.coverUrl,
      spotifyUrl: p.spotifyUrl,
      tracks: tracks.map((t) => ({
        title: t.title,
        artist: t.artist,
        album: t.album,
        coverUrl: t.coverUrl,
        previewUrl: t.previewUrl,
        durationMs: t.durationMs,
        notion: t.notion,
        notionOpen: t.notionOpen,
        source: t.source,
        spotifyId: t.spotifyId,
      })),
    });
  }
  return { app: "fakeify", version: 1, exportedAt: now(), playlists };
}

/* A backup is a file from outside the app, so nothing in it is trusted: every field is
   type-checked, length-capped and URLs are limited to the schemes the UI actually renders. */
const MAX_PLAYLISTS = 500;
const MAX_TRACKS = 5000;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const imageUrl = (v: unknown) =>
  typeof v === "string" && (/^https?:\/\//i.test(v) || /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(v)) ? v : null;
const mediaUrl = (v: unknown) => (typeof v === "string" && /^https?:\/\//i.test(v.trim()) ? v.trim() : null);
const spotifyLink = (v: unknown) => (typeof v === "string" && /^https:\/\/open\.spotify\.com\//i.test(v) ? v : null);

/** Adds every playlist in the backup as a NEW playlist — nothing already on the device is overwritten. */
export async function importBackup(data: unknown): Promise<{ playlists: number; tracks: number; firstId: string | null }> {
  if (!isObj(data) || !Array.isArray(data.playlists)) throw new BackupFormatError();
  const ops: Op[] = [];
  const base = Date.now();
  let firstId: string | null = null;
  let playlistCount = 0;
  let trackCount = 0;

  for (const raw of data.playlists.slice(0, MAX_PLAYLISTS)) {
    if (!isObj(raw)) continue;
    /* staggered timestamps keep the file's order in the "most recent first" sidebar */
    const stamp = new Date(base - playlistCount).toISOString();
    const playlist: Playlist = {
      id: uid(),
      name: text(raw.name, 300).trim() || "Untitled playlist",
      description: text(raw.description, 5000),
      coverUrl: imageUrl(raw.coverUrl),
      spotifyUrl: spotifyLink(raw.spotifyUrl),
      createdAt: stamp,
      updatedAt: stamp,
    };
    ops.push({ put: "playlists", value: playlist });
    if (!firstId) firstId = playlist.id;
    playlistCount += 1;

    let index = 0;
    for (const rt of Array.isArray(raw.tracks) ? raw.tracks.slice(0, MAX_TRACKS) : []) {
      if (!isObj(rt)) continue;
      const title = text(rt.title, 500).trim();
      if (!title) continue;
      const ms = typeof rt.durationMs === "number" && Number.isFinite(rt.durationMs) && rt.durationMs > 0 ? Math.round(rt.durationMs) : null;
      ops.push({
        put: "tracks",
        value: {
          id: uid(),
          playlistId: playlist.id,
          title,
          artist: text(rt.artist, 500).trim() || "Unknown artist",
          album: text(rt.album, 500),
          coverUrl: imageUrl(rt.coverUrl),
          previewUrl: mediaUrl(rt.previewUrl),
          durationMs: ms,
          notion: text(rt.notion, 50000),
          notionOpen: rt.notionOpen === true,
          source: text(rt.source, 40) || "manual",
          spotifyId: text(rt.spotifyId, 100) || null,
          orderIndex: index,
          createdAt: stamp,
        },
      });
      index += 1;
      trackCount += 1;
    }
  }

  if (!playlistCount) throw new BackupFormatError("That backup has no playlists in it");
  await commit(ops);
  return { playlists: playlistCount, tracks: trackCount, firstId };
}

/* First visit in a browser: load the starter content that ships with the site (same format as
   a backup). Runs once per browser — deleting every playlist later does not bring it back. */
let starterPromise: Promise<void> | null = null;
export function ensureStarter(starter: unknown): Promise<void> {
  if (!starterPromise) {
    starterPromise = (async () => {
      if (await readMeta("seeded")) return;
      const existing = await readAll<Playlist>("playlists");
      if (!existing.length) {
        try {
          await importBackup(starter);
        } catch (e) {
          /* an empty or malformed starter file just means "start with nothing" */
          if (!(e instanceof BackupFormatError)) throw e;
        }
      }
      await commit([{ meta: "seeded", value: now() }]);
    })();
  }
  return starterPromise;
}
