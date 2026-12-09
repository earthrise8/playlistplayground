"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";
import {
  Search, Plus, Play, Pause, Music2, Upload, Camera, Pencil, Trash2, X,
  ChevronDown, ChevronUp, GripVertical, ExternalLink, ListMusic, Sparkles,
  Check, Loader2, Copy, MoreHorizontal, Link2, SkipForward, SkipBack,
  Disc3, Library, NotebookPen, Eye, ArrowUp, ArrowDown, Clock3, MousePointerClick, FileDown, HardDrive, Download,
} from "lucide-react";
import starter from "@/data/starter.json";
import * as store from "@/lib/store";
import type { Playlist, PlaylistSummary, Track as TrackT } from "@/lib/store";
import { searchSongs, importFromSpotify } from "@/lib/music";
import type { SearchHit } from "@/lib/music";

const THEME_OPTIONS = [
  { id: "spotify", label: "Spotify", accent: "#1DB954" },
  { id: "pandora", label: "Pandora", accent: "#00A0E3" },
  { id: "amazon", label: "Amazon Music", accent: "#25D1DA" },
  { id: "apple", label: "Apple Music", accent: "#FA243C" },
  { id: "youtube", label: "YouTube Music", accent: "#FF0033" },
] as const;
type Theme = (typeof THEME_OPTIONS)[number]["id"];
let selectedTheme: Theme = "spotify";
const themeSubscribers = new Set<() => void>();

function getThemeSnapshot(): Theme {
  try {
    const savedTheme = window.localStorage.getItem("fakeify-theme");
    selectedTheme = THEME_OPTIONS.find((option) => option.id === savedTheme)?.id || "spotify";
  } catch {
    // Keep the in-memory preference when browser storage is unavailable.
  }
  return selectedTheme;
}

function subscribeToTheme(listener: () => void) {
  themeSubscribers.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    themeSubscribers.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function getServerThemeSnapshot(): Theme {
  return "spotify";
}

/* ---------------- types & helpers ---------------- */
const GRADS = [
  "from-emerald-900 via-green-800 to-teal-950",
  "from-purple-900 via-indigo-800 to-slate-900",
  "from-rose-900 via-red-800 to-orange-950",
  "from-amber-800 via-orange-800 to-yellow-950",
  "from-sky-900 via-blue-800 to-indigo-950",
  "from-fuchsia-900 via-purple-800 to-pink-950",
];
function gradFor(name: string) {
  let h = 0; for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return GRADS[h % GRADS.length];
}
function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "♪";
}
function fmtMs(ms: number | null | undefined) {
  if (!ms) return "—";
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
function fmtTotal(ms: number | null | undefined) {
  if (!ms) return "0 min";
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} hr ${m % 60} min`;
}
function parseDurationToMs(v: string): number | null {
  const t = v.trim(); if (!t) return null;
  if (/^\d+\.\d+$/.test(t)) return Math.round(parseFloat(t) * 1000);
  const m = t.match(/^(\d+):([0-5]?\d)$/);
  if (m) return (parseInt(m[1]) * 60 + parseInt(m[2])) * 1000;
  if (/^\d+$/.test(t)) return parseInt(t) * 1000;
  return null;
}
type CoverDraft = {
  playlistId: string;
  playlistName: string;
  url: string;
  image: HTMLImageElement;
  zoom: number;
  x: number;
  y: number;
};

function cropPreviewStyle(draft: CoverDraft): CSSProperties {
  const cropSize = Math.min(draft.image.naturalWidth, draft.image.naturalHeight) / draft.zoom;
  return {
    backgroundImage: `url("${draft.url}")`,
    backgroundSize: `${draft.image.naturalWidth / cropSize * 100}% ${draft.image.naturalHeight / cropSize * 100}%`,
    backgroundPosition: `${draft.x}% ${draft.y}%`,
  };
}

function cropToSquareDataUrl(draft: CoverDraft): string {
  const cropSize = Math.min(draft.image.naturalWidth, draft.image.naturalHeight) / draft.zoom;
  const sx = (draft.image.naturalWidth - cropSize) * draft.x / 100;
  const sy = (draft.image.naturalHeight - cropSize) * draft.y / 100;
  const size = Math.max(1, Math.min(Math.round(cropSize), 720));
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not prepare the cover image");
  ctx.drawImage(draft.image, sx, sy, cropSize, cropSize, 0, 0, size, size);
  return canvas.toDataURL("image/jpeg", 0.88);
}

function fileSlug(name: string) {
  return (name || "playlist").replace(/[^a-z0-9\-_ ]+/gi, "").trim().replace(/\s+/g, "-").slice(0, 60) || "playlist";
}
function saveFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function CoverBox({ url, name, className = "", iconSize = 28 }: { url: string | null; name: string; className?: string; iconSize?: number }) {
  if (url) return <img src={url} alt={name} className={`object-cover aspect-square ${className}`} />;
  return (
    <div className={`aspect-square bg-gradient-to-br ${gradFor(name)} flex flex-col items-center justify-center ${className}`}>
      <Music2 size={iconSize} className="text-white/80" />
      <span className="text-white/60 font-black tracking-tight mt-1" style={{ fontSize: Math.max(10, iconSize * 0.55) }}>{initials(name)}</span>
    </div>
  );
}

/* ---------------- track row ---------------- */
function TrackRow(props: {
  track: TrackT; index: number; isPlaying: boolean; presentMode: boolean;
  onTogglePreview: (t: TrackT) => void;
  onToggleNotion: (t: TrackT) => void;
  onSaveNotion: (t: TrackT, notion: string) => Promise<boolean>;
  onDelete: (t: TrackT) => void;
  onDuplicate: (t: TrackT) => void;
  onEdit: (t: TrackT) => void;
  onMove: (t: TrackT, dir: -1 | 1) => void;
  dragEnabled: boolean; onDragHandleDown: (id: string) => void;
  onDragStart: (id: string) => void; onDragOverRow: (id: string) => void; onDragEnd: () => void;
}) {
  const { track: t, index } = props;
  const open = props.presentMode ? true : t.notionOpen;
  const [draft, setDraft] = useState(t.notion || "");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const dirty = draft !== (t.notion || "");

  const save = async () => {
    setSaving(true);
    const ok = await props.onSaveNotion(t, draft);
    setSaving(false);
    if (!ok) return;
    setSaved(`Saved ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`);
    setTimeout(() => setSaved(""), 2600);
  };
  const insertPrompt = (s: string) => {
    setDraft((d) => (d.trim() ? d.replace(/\s*$/, "") + "\n" + s : s));
  };

  return (
    <>
      <div
        draggable={props.dragEnabled}
        onDragStart={() => props.onDragStart(t.id)}
        onDragOver={(e) => { e.preventDefault(); props.onDragOverRow(t.id); }}
        onDragEnd={props.onDragEnd}
        className={`group grid grid-cols-[28px_24px_minmax(0,1fr)_auto] md:grid-cols-[28px_32px_minmax(0,2fr)_minmax(0,1.4fr)_92px_110px_44px] items-center gap-3 px-3 md:px-4 py-2.5 rounded-md hover:bg-white/[0.07] ${props.isPlaying ? "bg-white/[0.05]" : ""} ${open ? "bg-white/[0.04]" : ""}`}
      >
        <button title="Drag to reorder" onMouseDown={() => props.onDragHandleDown(t.id)} className="cursor-grab active:cursor-grabbing text-zinc-600 hover:text-zinc-300 hidden md:flex justify-center"><GripVertical size={16} /></button>
        <div className="text-center w-6">
          {props.isPlaying ? (
            <span className="flex items-end justify-center gap-[2px] h-4"><span className="eq-bar w-[3px] h-4 bg-[#1DB954] rounded-full inline-block" /><span className="eq-bar w-[3px] h-4 bg-[#1DB954] rounded-full inline-block" /><span className="eq-bar w-[3px] h-4 bg-[#1DB954] rounded-full inline-block" /><span className="eq-bar w-[3px] h-4 bg-[#1DB954] rounded-full inline-block" /></span>
          ) : t.previewUrl ? (
            <button onClick={() => props.onTogglePreview(t)} className="text-zinc-400 hover:text-white" title="Play 30s preview"><Play size={16} className="fill-current" /></button>
          ) : <span className="text-zinc-400 text-sm">{index + 1}</span>}
          {t.previewUrl && !props.isPlaying && <span className="hidden">{index + 1}</span>}
        </div>

        <div className="flex items-center gap-3 min-w-0">
          {!t.previewUrl && <span className="text-zinc-400 text-sm md:hidden w-4 text-center">{index + 1}</span>}
          <div className="w-10 h-10 shrink-0 rounded overflow-hidden bg-zinc-800">
            <CoverBox url={t.coverUrl} name={t.title} iconSize={16} className="w-10 h-10" />
          </div>
          <div className="min-w-0">
            <p className={`truncate text-[15px] font-medium leading-tight ${props.isPlaying ? "text-[#1DB954]" : "text-white"}`}>{t.title}</p>
            <p className="truncate text-[13px] text-[#a7a7a7] leading-tight mt-0.5">{t.artist}
              {t.source === "spotify" && <span className="ml-2 inline-flex align-middle items-center gap-1 text-[10px] font-bold text-black bg-[#1DB954] rounded-full px-1.5 py-px">SPOTIFY</span>}
            </p>
          </div>
        </div>

        <p className="hidden md:block truncate text-sm text-[#a7a7a7]">{t.album || "—"}</p>

        <div className="hidden md:flex items-center">
          {t.previewUrl ? (
            <button onClick={() => props.onTogglePreview(t)} className={`inline-flex items-center gap-1.5 rounded-full pl-2.5 pr-3 py-1.5 text-xs font-bold transition ${props.isPlaying ? "bg-[#1DB954] text-black" : "bg-white/10 text-white hover:bg-white/20"}`}>
              {props.isPlaying ? <Pause size={13} className="fill-current" /> : <Play size={13} className="fill-current" />} {props.isPlaying ? "Playing" : "Preview"}
            </button>
          ) : (
            <button onClick={() => props.onEdit(t)} className="text-[11px] font-semibold text-zinc-500 hover:text-[#1DB954] underline underline-offset-2 decoration-dotted" title="Add a preview link">+ preview link</button>
          )}
        </div>

        <div className="hidden md:flex items-center gap-2 text-sm text-[#a7a7a7] tabular-nums">
          <span className="w-10 text-right">{fmtMs(t.durationMs)}</span>
          <button onClick={() => props.onToggleNotion(t)} title={open ? "Collapse notion" : "Open notion — why is this song here?"} className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-bold border transition ${open ? "bg-[#1DB954] text-black border-[#1DB954]" : t.notion ? "border-[#1DB954]/60 text-[#1DB954] hover:bg-[#1DB954]/10" : "border-zinc-700 text-zinc-300 hover:border-zinc-400"}`}>
            <NotebookPen size={12} /> Notion {t.notion ? <span className={`w-1.5 h-1.5 rounded-full ${open ? "bg-black" : "bg-[#1DB954]"}`} /> : <span className="opacity-60">·</span>}
            {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        </div>

        <div className="flex md:hidden items-center gap-1 justify-end">
          <span className="text-xs text-[#a7a7a7] tabular-nums mr-1">{fmtMs(t.durationMs)}</span>
          {t.previewUrl && <button onClick={() => props.onTogglePreview(t)} className="w-8 h-8 grid place-items-center rounded-full bg-white/10">{props.isPlaying ? <Pause size={14} /> : <Play size={14} className="fill-current" />}</button>}
          <button onClick={() => props.onToggleNotion(t)} className={`w-8 h-8 grid place-items-center rounded-full ${open ? "bg-[#1DB954] text-black" : "bg-white/10 text-[#1DB954]"}`} title="Notion"><NotebookPen size={14} /></button>
        </div>

        {!props.presentMode && (
          <div className="relative hidden md:block">
            <button onClick={() => setMenuOpen((v) => !v)} className="text-zinc-400 hover:text-white p-1 opacity-0 group-hover:opacity-100 focus:opacity-100 transition" title="More actions"><MoreHorizontal size={18} /></button>
            {menuOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setMenuOpen(false)} />
                <div className="absolute right-0 top-8 z-40 w-52 rounded-xl bg-[#282828] shadow-2xl border border-white/10 py-1.5 text-sm anim-fade-up">
                  <button className="w-full text-left px-3.5 py-2 hover:bg-white/10 flex gap-2.5 items-center" onClick={() => { setMenuOpen(false); props.onToggleNotion(t); }}><NotebookPen size={15} /> Toggle notion</button>
                  <button className="w-full text-left px-3.5 py-2 hover:bg-white/10 flex gap-2.5 items-center" onClick={() => { setMenuOpen(false); props.onEdit(t); }}><Pencil size={15} /> Edit song / preview link</button>
                  <button className="w-full text-left px-3.5 py-2 hover:bg-white/10 flex gap-2.5 items-center" onClick={() => { setMenuOpen(false); props.onDuplicate(t); }}><Copy size={15} /> Duplicate</button>
                  <button className="w-full text-left px-3.5 py-2 hover:bg-white/10 flex gap-2.5 items-center" onClick={() => { setMenuOpen(false); props.onMove(t, -1); }}><ArrowUp size={15} /> Move up</button>
                  <button className="w-full text-left px-3.5 py-2 hover:bg-white/10 flex gap-2.5 items-center" onClick={() => { setMenuOpen(false); props.onMove(t, 1); }}><ArrowDown size={15} /> Move down</button>
                  <div className="h-px bg-white/10 my-1.5" />
                  <button className="w-full text-left px-3.5 py-2 hover:bg-white/10 text-red-400 flex gap-2.5 items-center" onClick={() => { setMenuOpen(false); props.onDelete(t); }}><Trash2 size={15} /> Remove from playlist</button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {open && (
        <div className="mx-3 md:mx-4 mb-3 ml-10 md:ml-[76px] mr-3 md:mr-16 rounded-xl bg-[#1c1c1c] border border-white/[0.07] border-l-4 border-l-[#1DB954] p-4 md:p-5 anim-fade-up">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <p className="flex items-center gap-2 text-sm font-bold"><span className="w-6 h-6 grid place-items-center rounded-full bg-[#1DB954] text-black"><NotebookPen size={13} /></span> Notion <span className="text-zinc-500 font-normal">— why is “{t.title}” on this playlist?</span></p>
            <span className="text-[11px] text-zinc-500">{saved ? <span className="text-[#1DB954] font-semibold inline-flex items-center gap-1"><Check size={12} /> {saved}</span> : dirty ? "Unsaved changes" : t.notion ? "Saved" : "Empty — add your reason below"}</span>
          </div>
          {!props.presentMode && (
            <div className="flex flex-wrap gap-1.5 mt-3">
              {["🎧 Sets the mood because…", "💭 Personal memory: ", "🎬 It fits the project theme because…", "🔗 Good transition into the next song because…", "👥 The audience will connect with it because…"].map((p) => (
                <button key={p} onClick={() => insertPrompt(p)} className="text-[11px] font-semibold bg-white/[0.07] hover:bg-white/[0.14] rounded-full px-2.5 py-1 text-zinc-300">{p.replace(/:$/, " …").replace(" …", "…")}</button>
              ))}
            </div>
          )}
          <textarea
            value={draft} readOnly={props.presentMode}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => { if (dirty && !props.presentMode) save(); }}
            placeholder={"Write why you included this song — e.g. “This is the emotional turning point. The lyrics about leaving home mirror chapter 2 of the project, and the tempo drop makes the audience feel… ”"}
            rows={3}
            className="mt-3 w-full resize-y rounded-lg bg-black/40 border border-white/10 focus:border-[#1DB954] focus:ring-1 focus:ring-[#1DB954] outline-none px-3.5 py-3 text-[15px] leading-relaxed text-zinc-100 placeholder:text-zinc-600 read-only:placeholder:text-transparent"
          />
          <div className="flex items-center justify-between mt-2">
            <span className="text-[11px] text-zinc-600">{draft.trim().length} characters • each notion toggles &amp; saves per-song — saved automatically when you click away</span>
            {!props.presentMode && (
              <button disabled={!dirty || saving} onClick={save} className="inline-flex items-center gap-1.5 rounded-full bg-[#1DB954] hover:bg-[#1ed760] disabled:opacity-30 disabled:cursor-not-allowed text-black text-xs font-bold px-4 py-1.5">
                {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Save notion
              </button>
            )}
          </div>
          {props.presentMode && !draft.trim() && <p className="text-sm text-zinc-500 italic">No notion written for this song yet.</p>}
        </div>
      )}
    </>
  );
}

/* ---------------- main page ---------------- */
export default function Page() {
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [playlist, setPlaylist] = useState<Playlist | null>(null);
  const [tracks, setTracks] = useState<TrackT[]>([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState("");
  const [fatal, setFatal] = useState("");
  const theme = useSyncExternalStore(subscribeToTheme, getThemeSnapshot, getServerThemeSnapshot);
  const [storageMode, setStorageMode] = useState<"device" | "memory">("device");
  const backupInputRef = useRef<HTMLInputElement>(null);

  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [editingDesc, setEditingDesc] = useState(false);
  const [draftDesc, setDraftDesc] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [confirmDeletePl, setConfirmDeletePl] = useState(false);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const [coverDraft, setCoverDraft] = useState<CoverDraft | null>(null);
  const [coverSaving, setCoverSaving] = useState(false);
  const coverDraftUrl = coverDraft?.url;
  useEffect(() => {
    if (!coverDraftUrl) return;
    return () => URL.revokeObjectURL(coverDraftUrl);
  }, [coverDraftUrl]);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<"search" | "manual" | "paste">("search");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [addedKeys, setAddedKeys] = useState<Set<string>>(new Set());
  const [manual, setManual] = useState({ title: "", artist: "", album: "", previewUrl: "", coverUrl: "", duration: "", notion: "" });
  const [pasteText, setPasteText] = useState("");
  const [pasteLookup, setPasteLookup] = useState(true);
  const [pasteBusy, setPasteBusy] = useState("");

  const [spotifyOpen, setSpotifyOpen] = useState(false);
  const [spotifyUrlInput, setSpotifyUrlInput] = useState("");
  const [spotifyMode, setSpotifyMode] = useState<"create" | "append">("create");
  const [spotifyBusy, setSpotifyBusy] = useState(false);
  const [spotifyResult, setSpotifyResult] = useState<string | null>(null);
  const [spotifyError, setSpotifyError] = useState("");

  const [filterQ, setFilterQ] = useState("");
  const [presentMode, setPresentMode] = useState(false);
  const [editTrack, setEditTrack] = useState<TrackT | null>(null);
  const [editForm, setEditForm] = useState({ title: "", artist: "", album: "", previewUrl: "", coverUrl: "", duration: "" });

  // audio
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const queueRef = useRef<TrackT[]>([]);
  const playAllRef = useRef(false);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [playerMeta, setPlayerMeta] = useState<{ title: string; artist: string; coverUrl: string | null; key: string } | null>(null);
  const [progress, setProgress] = useState(0);
  const [dur, setDur] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPlayAll, setIsPlayAll] = useState(false);

  const [pdfBusy, setPdfBusy] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragEnabledId, setDragEnabledId] = useState<string | null>(null);
  const tracksRef = useRef<TrackT[]>([]);
  useEffect(() => { tracksRef.current = tracks; }, [tracks]);

  const showToast = useCallback((m: string) => { setToast(m); setTimeout(() => setToast(""), 3400); }, []);

  const changeTheme = (value: string) => {
    const option = THEME_OPTIONS.find((item) => item.id === value);
    if (!option) return;
    selectedTheme = option.id;
    try {
      window.localStorage.setItem("fakeify-theme", option.id);
    } catch (e) {
      console.error(e);
      showToast("Theme changed, but couldn't save your preference");
    }
    themeSubscribers.forEach((listener) => listener());
  };

  /* every save goes to browser storage, which can be full or blocked — never fail silently */
  const safe = useCallback(async <T,>(work: Promise<T>): Promise<T | null> => {
    try { return await work; }
    catch (e) { console.error(e); showToast("Couldn't save on this device — browser storage may be full or blocked"); return null; }
  }, [showToast]);

  const fetchPlaylists = useCallback(async (): Promise<PlaylistSummary[]> => {
    const list = await store.listPlaylists();
    setPlaylists(list); return list;
  }, []);
  const fetchActive = useCallback(async (id: string) => {
    const d = await store.getPlaylist(id);
    if (d) { setPlaylist(d.playlist); setTracks(d.tracks); setActiveId(id); }
    return d;
  }, []);

  useEffect(() => {
    (async () => {
      try {
        /* first visit in this browser → load the starter playlists that ship with the site */
        await store.ensureStarter(starter);
        let list = await fetchPlaylists();
        if (!list.length) { await store.createPlaylist({ name: "My first playlist" }); list = await fetchPlaylists(); }
        if (list[0]) await fetchActive(list[0].id);
        setStorageMode(store.getStorageMode());
      } catch (e) {
        console.error(e);
        setFatal("This browser wouldn't let the site read or write its on-device storage. Check that site data isn't blocked for this site, then try again.");
      }
      setLoading(false);
    })();
  }, [fetchPlaylists, fetchActive]);

  useEffect(() => { if (playlist) { setDraftName(playlist.name); setDraftDesc(playlist.description); } }, [playlist?.id]); // eslint-disable-line

  const updateSearchQuery = (value: string) => {
    setSearchQuery(value);
    setSearching(value.trim().length >= 2);
    setSearchError("");
    if (value.trim().length < 2) {
      setSearchResults([]);
    }
  };

  /* search debounce */
  useEffect(() => {
    if (!drawerOpen || drawerTab !== "search") return;
    const q = searchQuery.trim();
    if (q.length < 2) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const results = await searchSongs(q);
        if (!cancelled) setSearchResults(results);
      } catch {
        if (!cancelled) { setSearchResults([]); setSearchError("Couldn't reach the music catalogue — check your connection (it also pauses you after about 20 searches a minute). You can still use Add manually."); }
      }
      if (!cancelled) setSearching(false);
    }, 450);
    return () => { cancelled = true; clearTimeout(t); };
  }, [searchQuery, drawerOpen, drawerTab]);

  /* ---------- audio logic ---------- */
  const playUrl = useCallback((url: string, meta: { title: string; artist: string; coverUrl: string | null; key: string }) => {
    const a = audioRef.current; if (!a) return;
    a.src = url; a.play().catch(() => showToast("Preview couldn't play in this browser"));
    setPlayerMeta(meta); setPlayingKey(meta.key); setIsPlaying(true);
  }, [showToast]);

  const togglePreview = useCallback((url: string | null, meta: { title: string; artist: string; coverUrl: string | null; key: string }) => {
    if (!url) { showToast("No preview link for this song — edit the song to add one"); return; }
    const a = audioRef.current; if (!a) return;
    if (playingKey === meta.key && playerMeta?.key === meta.key) {
      if (a.paused) { a.play().catch(() => {}); setIsPlaying(true); } else { a.pause(); setIsPlaying(false); }
      return;
    }
    playAllRef.current = false;
    setIsPlayAll(false);
    playUrl(url, meta);
  }, [playingKey, playerMeta, playUrl, showToast]);

  const toggleTrackPreview = (t: TrackT) => togglePreview(t.previewUrl, { title: t.title, artist: t.artist, coverUrl: t.coverUrl, key: t.id });

  const playAll = () => {
    const q = tracks.filter((t) => t.previewUrl);
    if (!q.length) { showToast("No songs with previews in this playlist — add a preview link or import from Spotify"); return; }
    queueRef.current = q; playAllRef.current = true; setIsPlayAll(true);
    const first = q[0];
    playUrl(first.previewUrl!, { title: first.title, artist: first.artist, coverUrl: first.coverUrl, key: first.id });
    showToast(`Playing all previews (${q.length} songs with previews)`);
  };

  const onAudioEnded = () => {
    setIsPlaying(false); setProgress(0);
    if (playAllRef.current && playerMeta) {
      const q = queueRef.current; const idx = q.findIndex((t) => t.id === playerMeta.key);
      const next = q[idx + 1];
      if (next?.previewUrl) { playUrl(next.previewUrl, { title: next.title, artist: next.artist, coverUrl: next.coverUrl, key: next.id }); return; }
      playAllRef.current = false; setIsPlayAll(false);
    }
  };

  /* ---------- playlist actions ---------- */
  const saveName = async () => {
    if (!playlist || !draftName.trim()) return;
    const p = await safe(store.updatePlaylist(playlist.id, { name: draftName.trim() }));
    if (!p) return;
    setPlaylist(p); setEditingName(false); fetchPlaylists(); showToast("Playlist renamed");
  };
  const saveDesc = async () => {
    if (!playlist) return;
    const p = await safe(store.updatePlaylist(playlist.id, { description: draftDesc }));
    if (!p) return;
    setPlaylist(p); setEditingDesc(false); fetchPlaylists(); showToast("Description saved");
  };

  const onCoverFile = async (file: File | undefined) => {
    if (!file || !playlist) return;
    if (!file.type.startsWith("image/")) { showToast("Please choose an image file"); return; }
    if (file.size > 9 * 1024 * 1024) { showToast("Image too large — please use under 9 MB"); return; }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      if (!image.naturalWidth || !image.naturalHeight) {
        URL.revokeObjectURL(url);
        showToast("Couldn't read that image — try a JPG or PNG");
        return;
      }
      setCoverDraft({ playlistId: playlist.id, playlistName: playlist.name, url, image, zoom: 1, x: 50, y: 50 });
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      showToast("Couldn't read that image — try a JPG or PNG");
    };
    image.src = url;
  };

  const saveCoverCrop = async () => {
    if (!coverDraft) return;
    let dataUrl: string;
    try { dataUrl = cropToSquareDataUrl(coverDraft); }
    catch (e) {
      console.error(e);
      showToast("Couldn't crop that image — try another file");
      return;
    }
    setCoverSaving(true);
    const p = await safe(store.updatePlaylist(coverDraft.playlistId, { coverUrl: dataUrl }));
    setCoverSaving(false);
    if (!p) return;
    if (playlist?.id === p.id) setPlaylist(p);
    await fetchPlaylists();
    setCoverDraft(null);
    showToast("Playlist cover saved");
  };

  const createPlaylist = async () => {
    const created = await safe(store.createPlaylist({ name: newName.trim() || "Untitled playlist" }));
    if (!created) return;
    setCreating(false); setNewName("");
    await fetchPlaylists(); await fetchActive(created.id);
    showToast("New fake playlist created — add a 1:1 cover & your first song");
  };

  const deletePlaylist = async () => {
    if (!playlist) return;
    const ok = await safe(store.deletePlaylist(playlist.id));
    setConfirmDeletePl(false);
    if (!ok) return;
    let list = await fetchPlaylists();
    if (!list.length) { await safe(store.createPlaylist({ name: "Untitled playlist" })); list = await fetchPlaylists(); }
    if (list[0]) await fetchActive(list[0].id);
    showToast("Playlist deleted");
  };

  const copyTracklist = async () => {
    const text = `${playlist?.name || "Playlist"}\n${playlist?.description || ""}\n\n` + tracks.map((t, i) => `${i + 1}. ${t.title} — ${t.artist} (${t.album || "single"})${t.notion ? `\n   Notion: ${t.notion}` : ""}`).join("\n");
    try { await navigator.clipboard.writeText(text); showToast("Tracklist with notions copied — paste it into your project ✓"); }
    catch { showToast("Copy blocked by browser — select the text manually"); }
  };

  /* ---------- backup file (the only way playlists leave this browser) ---------- */
  const exportBackup = async () => {
    try {
      const data = await store.exportBackup();
      const songs = data.playlists.reduce((n, p) => n + p.tracks.length, 0);
      saveFile(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), `fakeify-backup-${new Date().toISOString().slice(0, 10)}.json`);
      showToast(`Backup file saved — ${data.playlists.length} playlist${data.playlists.length === 1 ? "" : "s"}, ${songs} songs`);
    } catch (e) { console.error(e); showToast("Couldn't create the backup file"); }
  };

  const importBackupFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 60 * 1024 * 1024) { showToast("That file is too big to be a Fakeify backup"); return; }
    try {
      const result = await store.importBackup(JSON.parse(await file.text()));
      await fetchPlaylists();
      if (result.firstId) await fetchActive(result.firstId);
      showToast(`Imported ${result.playlists} playlist${result.playlists === 1 ? "" : "s"} (${result.tracks} songs) from the backup`);
    } catch (e) {
      console.error(e);
      showToast(e instanceof SyntaxError || e instanceof store.BackupFormatError ? "That file isn't a Fakeify backup (.json)" : "Couldn't save the imported playlists on this device");
    }
  };

  const downloadPdf = async () => {
    if (!playlist || pdfBusy) return;
    setPdfBusy(true);
    try {
      /* built in the browser from what is saved on this device; the PDF library only loads when asked for */
      const [{ buildPlaylistPdf }, saved] = await Promise.all([import("@/lib/pdf"), store.getPlaylist(playlist.id)]);
      if (!saved) throw new Error("Playlist not found on this device");
      const bytes = await buildPlaylistPdf(saved.playlist, saved.tracks);
      saveFile(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), `${fileSlug(saved.playlist.name)}.pdf`);
      showToast("PDF downloaded — cover, every song and all notions included ✓");
    } catch (e) {
      console.error(e);
      showToast("Couldn't build the PDF — please try again");
    } finally {
      setPdfBusy(false);
    }
  };

  /* ---------- track actions ---------- */
  const addTrack = async (payload: store.NewTrack): Promise<TrackT | null> => {
    if (!activeId) return null;
    const added = await safe(store.addTracks(activeId, [payload]));
    const track = added?.[0];
    if (!track) return null;
    setTracks((prev) => [...prev, track]); fetchPlaylists();
    return track;
  };

  const patchTrackLocal = (id: string, patch: Partial<TrackT>) => setTracks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  const toggleNotion = async (t: TrackT) => {
    const next = !t.notionOpen;
    patchTrackLocal(t.id, { notionOpen: next });
    store.updateTrack(t.id, { notionOpen: next }).catch(() => {});
  };
  const saveNotion = async (t: TrackT, notion: string): Promise<boolean> => {
    const saved = await safe(store.updateTrack(t.id, { notion, notionOpen: true }));
    if (!saved) return false;
    patchTrackLocal(t.id, { notion, notionOpen: true });
    return true;
  };
  const deleteTrack = async (t: TrackT) => {
    const ok = await safe(store.deleteTrack(t.id));
    if (!ok) return;
    setTracks((p) => p.filter((x) => x.id !== t.id)); fetchPlaylists(); showToast(`Removed “${t.title}”`);
  };
  const duplicateTrack = async (t: TrackT) => {
    const nt = await addTrack({ title: t.title, artist: t.artist, album: t.album, coverUrl: t.coverUrl, previewUrl: t.previewUrl, durationMs: t.durationMs, notion: t.notion, source: t.source });
    if (nt) showToast("Duplicated");
  };
  const openEdit = (t: TrackT) => {
    setEditTrack(t);
    setEditForm({ title: t.title, artist: t.artist, album: t.album, previewUrl: t.previewUrl || "", coverUrl: t.coverUrl || "", duration: t.durationMs ? `${Math.floor(t.durationMs / 60000)}:${String(Math.round(t.durationMs / 1000) % 60).padStart(2, "0")}` : "" });
  };
  const saveEditTrack = async () => {
    if (!editTrack) return;
    const payload = { title: editForm.title, artist: editForm.artist, album: editForm.album, previewUrl: editForm.previewUrl.trim() || null, coverUrl: editForm.coverUrl.trim() || null, durationMs: parseDurationToMs(editForm.duration) };
    const updated = await safe(store.updateTrack(editTrack.id, payload));
    if (!updated) return;
    patchTrackLocal(editTrack.id, updated);
    setEditTrack(null); showToast("Song updated");
  };

  const persistOrder = (list: TrackT[]) => {
    store.reorderTracks(list.map((t) => t.id)).catch(() => {});
  };
  const moveTrack = (t: TrackT, dir: -1 | 1) => {
    const idx = tracks.findIndex((x) => x.id === t.id); const j = idx + dir;
    if (j < 0 || j >= tracks.length) return;
    const copy = [...tracks]; const [it] = copy.splice(idx, 1); copy.splice(j, 0, it);
    setTracks(copy); persistOrder(copy);
  };
  const onDragOverRow = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    setTracks((prev) => {
      const from = prev.findIndex((t) => t.id === dragId); const to = prev.findIndex((t) => t.id === targetId);
      if (from < 0 || to < 0) return prev;
      const copy = [...prev]; const [it] = copy.splice(from, 1); copy.splice(to, 0, it); return copy;
    });
  };

  /* ---------- manual & paste ---------- */
  const submitManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manual.title.trim()) return;
    const t = await addTrack({ title: manual.title.trim(), artist: manual.artist.trim() || "Unknown artist", album: manual.album.trim(), previewUrl: manual.previewUrl.trim() || null, coverUrl: manual.coverUrl.trim() || null, durationMs: parseDurationToMs(manual.duration), notion: manual.notion, source: "manual" });
    if (t) { showToast(`Added “${t.title}” — open its Notion to explain why it's here`); setManual({ title: "", artist: "", album: "", previewUrl: "", coverUrl: "", duration: "", notion: "" }); setTracks((p) => p.map((x) => x.id === t.id ? { ...x, notionOpen: true } : x)); }
  };

  const submitPaste = async () => {
    const lines = pasteText.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    if (!lines.length) { showToast("Paste at least one line first"); return; }
    /* each line may be "Artist - Title", "Title - Artist" or "Title, Artist" — we resolve the
       orientation against the real catalogue result so nothing ends up reversed */
    const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "");
    const loose = (a: string, b: string) => {
      const na = norm(a), nb = norm(b);
      if (!na || !nb) return false;
      return na === nb || na.includes(nb) || nb.includes(na);
    };
    const raw = lines.map((line) => {
      const clean = line.replace(/^\d+[.)]\s*/, "").trim();
      const dashed = clean.split(/\s+[-–—]\s+/);
      if (dashed.length >= 2) return { a: dashed[0].trim(), b: dashed.slice(1).join(" - ").trim(), kind: "dash" as const };
      const comma = clean.split(",");
      if (comma.length >= 2) return { a: comma[0].trim(), b: comma.slice(1).join(",").trim(), kind: "title-first" as const };
      return { a: clean, b: null as string | null, kind: "title-only" as const };
    });
    const built: store.NewTrack[] = [];
    let lookupFailures = 0;
    for (let i = 0; i < raw.length; i++) {
      setPasteBusy(pasteLookup ? `Looking up artwork & previews… ${i + 1}/${raw.length}` : `Adding… ${i + 1}/${raw.length}`);
      const item = raw[i];
      let hit: SearchHit | null = null;
      if (pasteLookup && item.b) {
        try { hit = (await searchSongs(`${item.a} ${item.b}`, 1))[0] || null; } catch { lookupFailures += 1; }
      }
      let title = item.a, artist = "Unknown artist";
      if (item.b) {
        if (item.kind === "title-first") { title = item.a; artist = item.b; }
        else if (hit && loose(hit.title, item.a) && loose(hit.artist, item.b)) { title = item.a; artist = item.b; }
        else { title = item.b; artist = item.a; }
      }
      built.push({
        title, artist,
        album: hit?.album || "",
        coverUrl: hit?.coverUrl || null,
        previewUrl: hit?.previewUrl || null,
        durationMs: hit?.durationMs || null,
        source: "manual",
      });
    }
    const added = activeId ? await safe(store.addTracks(activeId, built)) : null;
    setPasteBusy("");
    if (!added) return;
    setPasteText(""); setTracks((p) => [...p, ...added]); fetchPlaylists(); setDrawerTab("search");
    showToast(lookupFailures
      ? `Imported ${added.length} songs — ${lookupFailures} couldn't be looked up (catalogue busy), so those have no artwork or preview`
      : `Imported ${added.length} songs — now toggle each Notion to add your comments`);
  };

  /* ---------- spotify import ---------- */
  const runSpotifyImport = async () => {
    setSpotifyBusy(true); setSpotifyError(""); setSpotifyResult(null);
    try {
      const imported = await importFromSpotify(spotifyUrlInput);
      const appendTo = spotifyMode === "append" ? activeId : null;
      let targetId: string;
      if (appendTo) {
        await store.updatePlaylist(appendTo, { spotifyUrl: imported.url });
        targetId = appendTo;
      } else {
        const created = await store.createPlaylist({
          name: imported.name,
          description: `Ported from Spotify • ${imported.tracks.length} songs • Add a notion to each track below to explain why it's here.`,
          coverUrl: imported.coverUrl,
          spotifyUrl: imported.url,
        });
        targetId = created.id;
      }
      const added = await store.addTracks(targetId, imported.tracks);
      await fetchPlaylists(); await fetchActive(targetId);
      setSpotifyResult(`Imported ${added.length} song${added.length === 1 ? "" : "s"} from “${imported.name}” ${appendTo ? "into this playlist" : "as a new playlist"}. Toggle each track's Notion to add your comments.`);
    } catch (e) {
      setSpotifyError(e instanceof Error && e.message ? e.message : "Spotify import failed");
    } finally {
      setSpotifyBusy(false);
    }
  };

  const filteredTracks = useMemo(() => {
    const q = filterQ.trim().toLowerCase(); if (!q) return tracks;
    return tracks.filter((t) => `${t.title} ${t.artist} ${t.album} ${t.notion}`.toLowerCase().includes(q));
  }, [tracks, filterQ]);

  const notionsWritten = tracks.filter((t) => t.notion.trim()).length;
  const totalMs = tracks.reduce((s, t) => s + (t.durationMs || 0), 0);
  const activeSummary = playlists.find((p) => p.id === activeId);

  if (loading) return <div className="h-screen bg-black grid place-items-center"><div className="text-center"><Loader2 className="animate-spin mx-auto text-[#1DB954]" size={36} /><p className="text-zinc-400 mt-3 text-sm">Loading your fake playlists…</p></div></div>;
  if (fatal) return <div className="h-screen bg-black grid place-items-center px-6"><div className="text-center max-w-md"><p className="text-xl font-black">Couldn&apos;t open your playlists</p><p className="text-zinc-400 mt-2 text-sm leading-relaxed">{fatal}</p><button onClick={() => window.location.reload()} className="mt-5 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black font-bold text-sm px-5 py-2.5">Try again</button></div></div>;

  return (
    <div className="app-shell h-screen flex flex-col bg-black text-white overflow-hidden" data-theme={theme}>
      <audio ref={audioRef} onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime)} onLoadedMetadata={(e) => setDur(e.currentTarget.duration || 0)} onEnded={onAudioEnded} onPlay={() => setIsPlaying(true)} onPause={() => setIsPlaying(false)} preload="none" />
      <input ref={coverInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => { onCoverFile(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={backupInputRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => { importBackupFile(e.target.files?.[0]); e.target.value = ""; }} />

      <div className="flex flex-1 min-h-0">
        {/* ---------- SIDEBAR ---------- */}
        {!presentMode && (
          <aside className="hidden lg:flex w-[292px] shrink-0 flex-col bg-black border-r border-white/[0.06] p-3 gap-3 overflow-y-auto">
            <div className="flex items-center gap-2.5 px-2 pt-1">
              <span className="w-9 h-9 rounded-full bg-[#1DB954] grid place-items-center shrink-0"><Disc3 size={21} className="text-black" /></span>
              <div className="leading-none">
                <p className="font-black text-[19px] tracking-tight">Fakeify</p>
                <p className="text-[9px] font-bold tracking-[0.18em] text-zinc-500 mt-1">PLAYLIST STUDIO FOR PROJECTS</p>
              </div>
            </div>
            <label className="px-2 text-[11px] font-bold text-zinc-400">
              Appearance
              <select aria-label="Color theme" value={theme} onChange={(e) => changeTheme(e.target.value)} className="mt-1.5 w-full rounded-lg bg-white/[0.08] border border-white/10 px-2.5 py-2 text-xs font-semibold text-white outline-none focus:border-[#1DB954]">
                {THEME_OPTIONS.map((option) => <option key={option.id} value={option.id} className="text-black">{option.label}</option>)}
              </select>
            </label>

            <div className="rounded-2xl bg-[#121212] p-2">
              <p className="flex items-center gap-2 px-2 py-2 text-[15px] font-bold text-zinc-200"><Library size={18} className="text-zinc-400" /> Your fake playlists</p>
              <div className="space-y-0.5">
                {playlists.map((p) => (
                  <button key={p.id} onClick={() => { setPresentMode(false); fetchActive(p.id); }} className={`w-full flex items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-white/[0.07] transition ${p.id === activeId ? "bg-white/[0.07]" : ""}`}>
                    <span className="w-11 h-11 rounded overflow-hidden shrink-0 shadow"><CoverBox url={p.coverUrl} name={p.name} iconSize={18} className="w-11 h-11" /></span>
                    <span className="min-w-0">
                      <span className={`block truncate text-[15px] font-medium ${p.id === activeId ? "text-white" : "text-zinc-200"}`}>{p.name}</span>
                      <span className="block text-[12px] text-zinc-500 truncate">Playlist • {p.trackCount} songs</span>
                    </span>
                    {p.id === activeId && <span className="ml-auto flex items-end gap-[2px] shrink-0"><span className="eq-bar w-[3px] h-3 bg-[#1DB954] rounded-full inline-block" /><span className="eq-bar w-[3px] h-3 bg-[#1DB954] rounded-full inline-block" /><span className="eq-bar w-[3px] h-3 bg-[#1DB954] rounded-full inline-block" /></span>}
                  </button>
                ))}
              </div>
              {creating ? (
                <div className="mt-2 px-2 pb-1 anim-fade-up">
                  <input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && createPlaylist()} placeholder="Playlist name…" className="w-full rounded-lg bg-white/10 border border-white/15 px-3 py-2 text-sm outline-none focus:border-[#1DB954]" />
                  <div className="flex gap-2 mt-2">
                    <button onClick={createPlaylist} className="flex-1 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black text-xs font-bold py-1.5">Create</button>
                    <button onClick={() => setCreating(false)} className="flex-1 rounded-full bg-white/10 hover:bg-white/20 text-xs font-bold py-1.5">Cancel</button>
                  </div>
                </div>
              ) : (
                <button onClick={() => setCreating(true)} className="mt-2 w-full flex items-center justify-center gap-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] py-2 text-[13px] font-bold text-zinc-200"><Plus size={15} /> New playlist</button>
              )}
            </div>

            <div className="rounded-2xl bg-gradient-to-b from-[#12351f] to-[#0d2015] border border-[#1DB954]/25 p-4">
              <p className="flex items-center gap-2 font-bold text-[15px]"><span className="w-7 h-7 rounded-full bg-[#1DB954] grid place-items-center"><Link2 size={15} className="text-black" /></span> Port from Spotify</p>
              <p className="text-[13px] leading-relaxed text-zinc-300/90 mt-2">Link any <b>public</b> Spotify playlist — we pull in the songs, artwork &amp; 30s previews, then you add a notion to each one.</p>
              <button onClick={() => { setSpotifyMode("create"); setSpotifyOpen(true); setSpotifyError(""); setSpotifyResult(null); }} className="mt-3 w-full rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black text-[13px] font-bold py-2">Import Spotify playlist</button>
              <button onClick={() => { setSpotifyMode("append"); setSpotifyOpen(true); }} className="mt-2 w-full rounded-full bg-white/10 hover:bg-white/20 text-[13px] font-bold py-2">Add to current playlist…</button>
            </div>

            <div className="rounded-2xl bg-[#121212] p-4">
              <p className="flex items-center gap-2 font-bold text-[13px] text-zinc-200"><HardDrive size={15} className="text-[#1DB954]" /> Saved on this device</p>
              <p className="text-[12px] leading-relaxed text-zinc-500 mt-1.5">Your playlists live in this browser only — nothing is uploaded, and other people or devices can&apos;t see them. Export a backup file to move them or keep them safe.</p>
              <div className="grid gap-2 mt-3">
                <button onClick={exportBackup} className="inline-flex items-center justify-center gap-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] py-2 text-[12px] font-bold text-zinc-200 whitespace-nowrap"><Download size={13} /> Export backup</button>
                <button onClick={() => backupInputRef.current?.click()} className="inline-flex items-center justify-center gap-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] py-2 text-[12px] font-bold text-zinc-200 whitespace-nowrap"><Upload size={13} /> Import backup</button>
              </div>
            </div>

            <div className="rounded-2xl bg-[#121212] p-4 text-[12px] leading-relaxed text-zinc-500">
              <p className="font-bold text-zinc-300 text-[13px] mb-1.5">How this fake works</p>
              <p>1. Upload a <b className="text-zinc-300">1:1 cover</b><br />2. Search &amp; add any song (preview optional)<br />3. Open a track&apos;s <b className="text-zinc-300">Notion</b> to explain why it&apos;s included<br />4. Present it — or copy the tracklist into your project.</p>
              <p className="mt-3 text-zinc-600">Fakeify is a mockup tool for school / coursework. Not affiliated with Spotify. Previews are official 30-second previews.</p>
            </div>
          </aside>
        )}

        {/* ---------- MAIN ---------- */}
        <main className="flex-1 min-w-0 overflow-y-auto bg-[#121212] rounded-none lg:rounded-l-xl lg:my-2 lg:mr-2 relative">
          {storageMode === "memory" && (
            <div className="bg-amber-400/15 border-b border-amber-400/30 text-amber-100 text-[13px] leading-relaxed px-4 py-2.5">
              <b>Not being saved:</b> this browser is blocking on-device storage (private window or strict privacy settings). You can still build a playlist, but it disappears when this tab closes — use <b>Export backup</b> or <b>Download PDF</b> before you leave.
            </div>
          )}
          {/* mobile top bar */}
          {!presentMode && (
            <div className="lg:hidden sticky top-0 z-20 bg-[#121212]/95 backdrop-blur px-4 pt-3 pb-2">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-full bg-[#1DB954] grid place-items-center shrink-0"><Disc3 size={17} className="text-black" /></span>
                <p className="font-black tracking-tight">Fakeify</p>
                <select value={activeId || ""} onChange={(e) => fetchActive(e.target.value)} className="ml-auto max-w-[170px] bg-white/10 border border-white/15 rounded-full text-xs font-semibold px-2.5 py-1.5 outline-none">
                  {playlists.map((p) => <option key={p.id} value={p.id} className="text-black">{p.name}</option>)}
                </select>
                <button onClick={() => setSpotifyOpen(true)} className="shrink-0 rounded-full bg-[#1DB954] text-black text-xs font-bold px-3 py-1.5">Spotify ↓</button>
              </div>
              <label className="mt-2 flex items-center gap-2 text-[11px] font-bold text-zinc-400">
                Appearance
                <select aria-label="Color theme" value={theme} onChange={(e) => changeTheme(e.target.value)} className="flex-1 rounded-full bg-white/10 border border-white/15 px-2.5 py-1.5 text-xs font-semibold text-white outline-none focus:border-[#1DB954]">
                  {THEME_OPTIONS.map((option) => <option key={option.id} value={option.id} className="text-black">{option.label}</option>)}
                </select>
              </label>
            </div>
          )}

          {/* playlist hero */}
          {playlist ? (
            <section className="relative bg-gradient-to-b from-[#2a5a3c] via-[#1c3d29]/80 to-[#121212] px-4 md:px-6 pt-5 md:pt-8 pb-5">
              <div className="flex flex-col sm:flex-row sm:items-end gap-5 md:gap-6">
                <div className="relative group shrink-0 w-[180px] h-[180px] md:w-[232px] md:h-[232px] shadow-2xl shadow-black/60 rounded-md overflow-hidden cursor-pointer" onClick={() => !presentMode && coverInputRef.current?.click()} title={presentMode ? "" : "Click to upload and reframe a cover"}>
                  <CoverBox url={playlist.coverUrl} name={playlist.name} iconSize={64} className="w-full h-full" />
                  {!presentMode && (
                    <span className="absolute inset-0 bg-black/65 opacity-0 group-hover:opacity-100 transition flex flex-col items-center justify-center gap-1.5 text-center px-3">
                      <Camera size={26} /><span className="text-xs font-bold">Upload or reframe cover</span><span className="text-[10px] text-zinc-300">Adjust the square crop</span>
                    </span>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-bold tracking-wide">Fake playlist {activeSummary?.spotifyUrl ? "• ported from Spotify" : "• made for a project"}</p>
                  {editingName && !presentMode ? (
                    <div className="flex items-center gap-2 mt-1.5">
                      <input autoFocus value={draftName} onChange={(e) => setDraftName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") saveName(); if (e.key === "Escape") setEditingName(false); }} onBlur={saveName} className="bg-black/40 border-b-2 border-[#1DB954] outline-none text-4xl md:text-6xl font-black tracking-tight w-full max-w-xl py-1" />
                    </div>
                  ) : (
                    <h1 className="text-[34px] leading-[1.02] md:text-6xl font-black tracking-tight mt-1.5 flex items-start gap-2 break-words">
                      <span>{playlist.name}</span>
                      {!presentMode && <button onClick={() => { setDraftName(playlist.name); setEditingName(true); }} title="Edit playlist name" className="mt-2 shrink-0 text-zinc-300 hover:text-[#1DB954]"><Pencil size={18} /></button>}
                    </h1>
                  )}

                  {editingDesc && !presentMode ? (
                    <div className="mt-2.5 max-w-2xl">
                      <textarea autoFocus value={draftDesc} onChange={(e) => setDraftDesc(e.target.value)} rows={3} placeholder="Describe this fake playlist — what project is it for? What's the vibe?" className="w-full rounded-lg bg-black/40 border border-white/20 focus:border-[#1DB954] outline-none px-3 py-2.5 text-sm leading-relaxed" />
                      <div className="flex gap-2 mt-2">
                        <button onClick={saveDesc} className="rounded-full bg-[#1DB954] text-black text-xs font-bold px-4 py-1.5">Save description</button>
                        <button onClick={() => setEditingDesc(false)} className="rounded-full bg-white/10 text-xs font-bold px-4 py-1.5">Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <p onClick={() => !presentMode && setEditingDesc(true)} className={`mt-2.5 max-w-2xl text-sm leading-relaxed ${playlist.description ? "text-zinc-200" : "text-zinc-400 italic cursor-pointer hover:text-zinc-200"}`} title={presentMode ? "" : "Click to edit description"}>
                      {playlist.description || (presentMode ? "" : "Click to add a description…")}
                      {!presentMode && playlist.description && <Pencil size={12} className="inline ml-2 text-zinc-500" />}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-3 text-[13px] text-zinc-200">
                    <span className="font-bold">Fakeify</span><span className="text-zinc-400">•</span><span>{tracks.length} songs</span><span className="text-zinc-400">•</span><span>{fmtTotal(totalMs)}</span>
                    <span className="text-zinc-400">•</span>
                    <span className={notionsWritten === tracks.length && tracks.length ? "text-[#1DB954] font-semibold" : "text-zinc-300"}><NotebookPen size={13} className="inline mr-1 -mt-0.5" />{notionsWritten}/{tracks.length} notions written</span>
                    {playlist.spotifyUrl && <a href={playlist.spotifyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-full bg-[#1DB954] text-black font-bold text-[11px] px-2.5 py-1 hover:bg-[#1ed760]"><ExternalLink size={11} /> Linked Spotify playlist</a>}
                  </div>
                  {tracks.length > 0 && (
                    <div className="mt-2.5 h-1.5 w-52 max-w-full rounded-full bg-white/15 overflow-hidden"><div className="h-full bg-[#1DB954] rounded-full transition-all" style={{ width: `${Math.round((notionsWritten / tracks.length) * 100)}%` }} /></div>
                  )}
                </div>
              </div>

              {/* action row */}
              <div className="flex flex-wrap items-center gap-3 mt-6">
                <button onClick={playAll} title="Play all song previews in order" className="w-14 h-14 rounded-full bg-[#1DB954] hover:bg-[#1ed760] hover:scale-105 transition grid place-items-center text-black shadow-lg shrink-0">
                  {playingKey && isPlaying ? <Pause size={26} className="fill-current" /> : <Play size={26} className="fill-current ml-1" />}
                </button>
                {!presentMode && (
                  <>
                    <button onClick={() => { setDrawerOpen(true); setDrawerTab("search"); }} className="inline-flex items-center gap-1.5 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black font-bold text-sm px-5 py-2.5"><Plus size={17} /> Add songs</button>
                    <button onClick={() => { setSpotifyMode("append"); setSpotifyOpen(true); setSpotifyError(""); setSpotifyResult(null); }} className="inline-flex items-center gap-1.5 rounded-full border border-white/30 hover:border-white hover:bg-white/10 font-bold text-sm px-4 py-2.5"><Link2 size={16} className="text-[#1DB954]" /> Import from Spotify</button>
                    <button onClick={() => setPresentMode(true)} className="inline-flex items-center gap-1.5 rounded-full border border-white/30 hover:border-white hover:bg-white/10 font-bold text-sm px-4 py-2.5"><Eye size={16} /> Present</button>
                    <button onClick={copyTracklist} className="inline-flex items-center gap-1.5 rounded-full border border-white/30 hover:border-white hover:bg-white/10 font-bold text-sm px-4 py-2.5"><Copy size={15} /> Copy tracklist + notions</button>
                    <div className="relative ml-auto lg:ml-0">
                      <details className="group">
                        <summary className="list-none cursor-pointer rounded-full border border-white/30 hover:border-white p-2.5"><MoreHorizontal size={18} /></summary>
                        <div className="absolute right-0 top-12 z-40 w-60 rounded-xl bg-[#282828] shadow-2xl border border-white/10 py-1.5 text-sm">
                          <button className="w-full text-left px-3.5 py-2 hover:bg-white/10 flex gap-2.5 items-center" onClick={() => coverInputRef.current?.click()}><Upload size={15} /> Upload / reframe cover…</button>
                          <button className="w-full text-left px-3.5 py-2 hover:bg-white/10 flex gap-2.5 items-center" onClick={() => { setDraftName(playlist.name); setEditingName(true); }}><Pencil size={15} /> Edit playlist name</button>
                          <button className="w-full text-left px-3.5 py-2 hover:bg-white/10 flex gap-2.5 items-center" onClick={() => { setDraftDesc(playlist.description); setEditingDesc(true); }}><NotebookPen size={15} /> Edit description</button>
                          <button className="w-full text-left px-3.5 py-2 hover:bg-white/10 flex gap-2.5 items-center" onClick={downloadPdf} disabled={pdfBusy}>{pdfBusy ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} />} Download PDF</button>
                          <button className="w-full text-left px-3.5 py-2 hover:bg-white/10 flex gap-2.5 items-center" onClick={exportBackup}><Download size={15} /> Export backup (all playlists)</button>
                          <button className="w-full text-left px-3.5 py-2 hover:bg-white/10 flex gap-2.5 items-center" onClick={() => backupInputRef.current?.click()}><HardDrive size={15} /> Import backup…</button>
                          {playlist.coverUrl && <button className="w-full text-left px-3.5 py-2 hover:bg-white/10 flex gap-2.5 items-center" onClick={async () => { const p = await safe(store.updatePlaylist(playlist.id, { coverUrl: null })); if (!p) return; setPlaylist(p); fetchPlaylists(); showToast("Cover removed"); }}><Trash2 size={15} /> Remove cover</button>}
                          <div className="h-px bg-white/10 my-1.5" />
                          <button className="w-full text-left px-3.5 py-2 hover:bg-white/10 text-red-400 flex gap-2.5 items-center" onClick={() => setConfirmDeletePl(true)}><Trash2 size={15} /> Delete this playlist</button>
                        </div>
                      </details>
                    </div>
                  </>
                )}
                {presentMode && (
                  <>
                    <button onClick={downloadPdf} disabled={pdfBusy} className="inline-flex items-center gap-1.5 rounded-full bg-[#1DB954] hover:bg-[#1ed760] disabled:opacity-60 text-black font-bold text-sm px-4 py-2.5">
                      {pdfBusy ? <Loader2 size={16} className="animate-spin" /> : <FileDown size={16} />} {pdfBusy ? "Building PDF…" : "Download PDF"}
                    </button>
                    <button onClick={() => setPresentMode(false)} className="inline-flex items-center gap-1.5 rounded-full border border-white/30 hover:border-white hover:bg-white/10 font-bold text-sm px-4 py-2.5"><X size={15} /> Exit presentation</button>
                  </>
                )}
              </div>
              {presentMode && <p className="mt-3 text-xs text-zinc-400 flex items-center gap-1.5"><MousePointerClick size={13} className="text-[#1DB954]" /> Presenting — every notion is expanded. Play buttons still work for previews. Hit <b className="text-zinc-300">Download PDF</b> to save the full list with all notions.</p>}
            </section>
          ) : null}

          {/* tracklist */}
          <section className="px-2 md:px-4 pb-40">
            <div className="flex flex-wrap items-center gap-2 px-2 md:px-0 py-3">
              <div className="relative flex-1 min-w-[180px] max-w-xs">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
                <input value={filterQ} onChange={(e) => setFilterQ(e.target.value)} placeholder="Filter this playlist…" className="w-full rounded-full bg-white/[0.08] border border-white/10 focus:border-[#1DB954] outline-none pl-9 pr-8 py-2 text-sm placeholder:text-zinc-500" />
                {filterQ && <button onClick={() => setFilterQ("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"><X size={14} /></button>}
              </div>
              {!presentMode && tracks.length > 0 && (
                <div className="flex gap-2 ml-auto">
                  <button onClick={async () => { setTracks((p) => p.map((t) => ({ ...t, notionOpen: true }))); store.setNotionOpen(tracks.map((t) => t.id), true).catch(() => {}); }} className="text-xs font-bold rounded-full bg-white/[0.08] hover:bg-white/[0.15] px-3 py-1.5">Expand all notions</button>
                  <button onClick={() => { setTracks((p) => p.map((t) => ({ ...t, notionOpen: false }))); store.setNotionOpen(tracks.map((t) => t.id), false).catch(() => {}); }} className="text-xs font-bold rounded-full bg-white/[0.08] hover:bg-white/[0.15] px-3 py-1.5">Collapse all</button>
                </div>
              )}
            </div>

            <div className="hidden md:grid grid-cols-[28px_32px_minmax(0,2fr)_minmax(0,1.4fr)_92px_110px_44px] gap-3 px-4 pb-2 border-b border-white/[0.08] text-[12px] font-semibold text-zinc-400">
              <span></span><span className="text-center">#</span><span>Title</span><span>Album</span><span>Preview</span><span className="flex items-center gap-1"><Clock3 size={12} className="inline" /> Notion</span><span></span>
            </div>

            {tracks.length === 0 ? (
              <div className="text-center py-16 px-6 anim-fade-up">
                <span className="mx-auto w-20 h-20 rounded-full bg-white/[0.06] grid place-items-center"><ListMusic size={36} className="text-zinc-400" /></span>
                <h2 className="text-2xl font-black mt-5">No songs yet — let&apos;s fake it</h2>
                <p className="text-zinc-400 text-sm mt-2 max-w-md mx-auto leading-relaxed">Search any song in the world and add it (with or without a preview), paste a whole list at once, or port a real Spotify playlist straight in.</p>
                {!presentMode && (
                  <div className="flex flex-wrap justify-center gap-2.5 mt-6">
                    <button onClick={() => { setDrawerOpen(true); setDrawerTab("search"); }} className="rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black font-bold text-sm px-5 py-2.5 inline-flex items-center gap-1.5"><Search size={16} /> Search &amp; add songs</button>
                    <button onClick={() => { setSpotifyMode("create"); setSpotifyOpen(true); }} className="rounded-full border border-white/30 hover:border-white font-bold text-sm px-5 py-2.5 inline-flex items-center gap-1.5"><Link2 size={16} className="text-[#1DB954]" /> Import Spotify playlist</button>
                    <button onClick={() => { setDrawerOpen(true); setDrawerTab("paste"); }} className="rounded-full border border-white/30 hover:border-white font-bold text-sm px-5 py-2.5">Paste a list</button>
                  </div>
                )}
              </div>
            ) : filteredTracks.length === 0 ? (
              <p className="text-center text-zinc-500 py-12 text-sm">No songs match “{filterQ}”.</p>
            ) : (
              <div className="pt-1.5">
                {filteredTracks.map((t) => (
                  <TrackRow
                    key={t.id} track={t} index={tracks.findIndex((x) => x.id === t.id)}
                    isPlaying={playingKey === t.id && !!playerMeta && playerMeta.key === t.id}
                    presentMode={presentMode}
                    onTogglePreview={toggleTrackPreview} onToggleNotion={toggleNotion} onSaveNotion={saveNotion}
                    onDelete={deleteTrack} onDuplicate={duplicateTrack} onEdit={openEdit} onMove={moveTrack}
                    dragEnabled={dragEnabledId === t.id} onDragHandleDown={(id) => setDragEnabledId(id)}
                    onDragStart={(id) => setDragId(id)}
                    onDragOverRow={onDragOverRow}
                    onDragEnd={() => { setDragEnabledId(null); if (dragId) persistOrder(tracksRef.current); setDragId(null); }}
                  />
                ))}
              </div>
            )}

            {tracks.length > 0 && (
              <p className="px-4 pt-6 text-[12px] text-zinc-600">Tip: hover a row and drag <GripVertical size={12} className="inline" /> to reorder • Click <b className="text-zinc-400">+ preview link</b> on any song to attach your own preview URL • Notion toggles are per-song and saved.</p>
            )}
          </section>
        </main>

        {/* ---------- ADD-SONGS DRAWER ---------- */}
        {drawerOpen && !presentMode && playlist && (
          <aside className="fixed lg:relative z-40 inset-y-0 right-0 w-full sm:w-[420px] shrink-0 bg-[#121212] lg:bg-black border-l border-white/10 flex flex-col anim-drawer shadow-2xl">
            <div className="flex items-center gap-2 p-4 pb-3">
              <p className="font-black text-lg">Add songs</p>
              <span className="text-[11px] font-bold bg-[#1DB954] text-black rounded-full px-2 py-0.5">to “{playlist.name}”</span>
              <button onClick={() => setDrawerOpen(false)} className="ml-auto text-zinc-400 hover:text-white p-1"><X size={20} /></button>
            </div>
            <div className="flex gap-1.5 px-4">
              {([["search", "Search music"], ["manual", "Add manually"], ["paste", "Paste list"]] as const).map(([k, label]) => (
                <button key={k} onClick={() => setDrawerTab(k)} className={`rounded-full px-3.5 py-1.5 text-[13px] font-bold transition ${drawerTab === k ? "bg-white text-black" : "bg-white/[0.08] text-zinc-300 hover:bg-white/[0.15]"}`}>{label}</button>
              ))}
            </div>

            {drawerTab === "search" && (
              <div className="flex-1 flex flex-col min-h-0 px-4 py-3">
                <div className="relative">
                  <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500" />
                  <input autoFocus value={searchQuery} onChange={(e) => updateSearchQuery(e.target.value)} placeholder="Search any song or artist…" className="w-full rounded-full bg-white/[0.08] border border-white/15 focus:border-[#1DB954] outline-none pl-10 pr-9 py-2.5 text-sm" />
                  {searchQuery && <button onClick={() => updateSearchQuery("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400"><X size={15} /></button>}
                </div>
                <p className="text-[11px] text-zinc-500 mt-2 leading-relaxed">Press <Play size={10} className="inline fill-current" /> to hear the 30s preview <b className="text-zinc-400">before</b> adding, or hit <b className="text-zinc-400">Add</b> straight away — no preview needed.</p>
                <div className="flex-1 overflow-y-auto mt-3 -mx-1 px-1 space-y-0.5">
                  {searching && <div className="flex items-center gap-2 text-sm text-zinc-400 py-8 justify-center"><Loader2 size={17} className="animate-spin text-[#1DB954]" /> Searching…</div>}
                  {!searching && searchError && <p className="text-sm text-amber-300 bg-amber-400/10 border border-amber-400/25 rounded-xl px-3 py-2.5">{searchError}</p>}
                  {!searching && !searchQuery.trim() && (
                    <div className="py-8 text-center">
                      <Music2 size={34} className="mx-auto text-zinc-600" />
                      <p className="text-sm text-zinc-400 mt-3 font-semibold">Try searching:</p>
                      <div className="flex flex-wrap justify-center gap-1.5 mt-2.5">
                        {["Blinding Lights", "Taylor Swift", "lofi beats", "Daft Punk", "classical piano"].map((s) => <button key={s} onClick={() => updateSearchQuery(s)} className="text-xs font-semibold bg-white/[0.08] hover:bg-white/[0.16] rounded-full px-3 py-1.5">{s}</button>)}
                      </div>
                    </div>
                  )}
                  {!searching && searchQuery.trim().length >= 2 && !searchResults.length && !searchError && <p className="text-sm text-zinc-500 text-center py-8">No results for “{searchQuery}”. Try fewer words, or use Add manually.</p>}
                  {searchResults.map((r, i) => {
                    const key = `${r.title}|${r.artist}|${r.previewUrl || ""}`;
                    const added = addedKeys.has(key);
                    const isP = playingKey === `search-${i}`;
                    return (
                      <div key={i} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-white/[0.06] group">
                        <div className="relative w-11 h-11 rounded overflow-hidden bg-zinc-800 shrink-0">
                          <CoverBox url={r.coverUrl} name={r.title} iconSize={17} className="w-11 h-11" />
                          <button onClick={() => togglePreview(r.previewUrl, { title: r.title, artist: r.artist, coverUrl: r.coverUrl, key: `search-${i}` })} title={r.previewUrl ? "Play preview" : "No preview available"} className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 transition grid place-items-center text-white">
                            {isP && isPlaying ? <Pause size={17} className="fill-current" /> : <Play size={17} className="fill-current" />}
                          </button>
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[14px] font-medium leading-tight">{r.title}</p>
                          <p className="truncate text-[12px] text-zinc-500 leading-tight mt-0.5">{r.artist} • {fmtMs(r.durationMs)}</p>
                        </div>
                        {r.previewUrl ? (
                          <button onClick={() => togglePreview(r.previewUrl, { title: r.title, artist: r.artist, coverUrl: r.coverUrl, key: `search-${i}` })} className={`w-8 h-8 grid place-items-center rounded-full shrink-0 ${isP ? "bg-[#1DB954] text-black" : "bg-white/10 hover:bg-white/20"}`} title="Preview without adding">{isP && isPlaying ? <Pause size={13} /> : <Play size={13} className="fill-current" />}</button>
                        ) : <span className="text-[10px] text-zinc-600 shrink-0 w-8 text-center">no preview</span>}
                        <button disabled={added} onClick={async () => { const t = await addTrack({ ...r, source: "search" }); if (t) { setAddedKeys((s) => new Set(s).add(key)); showToast(`Added “${r.title}” — toggle its Notion in the list`); } }} className={`shrink-0 inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold transition ${added ? "bg-[#1DB954]/20 text-[#1DB954] cursor-default" : "bg-white text-black hover:bg-[#1DB954]"}`}>
                          {added ? <><Check size={13} /> Added</> : <><Plus size={13} /> Add</>}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {drawerTab === "manual" && (
              <form onSubmit={submitManual} className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
                <p className="text-[12px] text-zinc-500 leading-relaxed">For songs that don&apos;t show up in search — or when you already have a link. Everything except the title is optional.</p>
                {([
                  ["title", "Song title *", "e.g. Nights Like This"],
                  ["artist", "Artist", "e.g. The Weeknd"],
                  ["album", "Album / single", "e.g. After Hours"],
                  ["previewUrl", "Preview link (optional)", "mp3 URL, Spotify preview, YouTube…"],
                  ["coverUrl", "Song cover image URL (optional)", "https://…  (square works best)"],
                  ["duration", "Duration (optional)", "3:24  or  204"],
                ] as const).map(([k, label, ph]) => (
                  <label key={k} className="block">
                    <span className="text-[12px] font-bold text-zinc-300">{label}</span>
                    <input value={(manual as any)[k]} onChange={(e) => setManual({ ...manual, [k]: e.target.value })} placeholder={ph} className="mt-1 w-full rounded-lg bg-white/[0.07] border border-white/12 focus:border-[#1DB954] outline-none px-3 py-2.5 text-sm" />
                  </label>
                ))}
                <label className="block">
                  <span className="text-[12px] font-bold text-zinc-300 flex items-center gap-1.5"><NotebookPen size={13} className="text-[#1DB954]" /> Notion — why is this song here? (optional now, editable later)</span>
                  <textarea value={manual.notion} onChange={(e) => setManual({ ...manual, notion: e.target.value })} rows={3} placeholder="Because…" className="mt-1 w-full resize-y rounded-lg bg-white/[0.07] border border-white/12 focus:border-[#1DB954] outline-none px-3 py-2.5 text-sm" />
                </label>
                <button className="w-full rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black font-bold text-sm py-3">Add song to playlist</button>
                {manual.coverUrl.startsWith("http") && <div className="w-24 h-24 rounded overflow-hidden mx-auto"><CoverBox url={manual.coverUrl} name={manual.title || "?"} iconSize={24} className="w-24 h-24" /></div>}
              </form>
            )}

            {drawerTab === "paste" && (
              <div className="flex-1 overflow-y-auto px-4 py-3 flex flex-col">
                <p className="text-[12px] text-zinc-500 leading-relaxed">One song per line, as <span className="text-zinc-300 font-semibold">Artist - Title</span> or <span className="text-zinc-300 font-semibold">Title - Artist</span> — we auto-detect which is which. We&apos;ll look up real artwork, duration &amp; 30s previews for each one, then you can add a notion to every track.</p>
                <textarea value={pasteText} onChange={(e) => setPasteText(e.target.value)} rows={9} placeholder={"The Weeknd - Blinding Lights\nDua Lipa - Levitating\nHarry Styles - As It Was\nM83 - Midnight City"} className="mt-3 w-full resize-y rounded-xl bg-white/[0.07] border border-white/12 focus:border-[#1DB954] outline-none px-3.5 py-3 text-sm font-mono leading-relaxed" />
                <label className="flex items-center gap-2.5 mt-3 text-sm text-zinc-300 cursor-pointer select-none">
                  <input type="checkbox" checked={pasteLookup} onChange={(e) => setPasteLookup(e.target.checked)} className="w-4 h-4 accent-[#1DB954]" />
                  Look up artwork &amp; previews automatically
                </label>
                <button disabled={!!pasteBusy} onClick={submitPaste} className="mt-4 w-full rounded-full bg-[#1DB954] hover:bg-[#1ed760] disabled:opacity-50 text-black font-bold text-sm py-3 inline-flex items-center justify-center gap-2">
                  {pasteBusy ? <><Loader2 size={16} className="animate-spin" /> {pasteBusy}</> : <>Import pasted songs</>}
                </button>
                <div className="mt-4 rounded-xl bg-white/[0.05] border border-white/10 p-3.5 text-[12px] text-zinc-400 leading-relaxed">
                  <b className="text-zinc-200">No Spotify link handy?</b> Copy any playlist&apos;s track titles into here — format doesn&apos;t need to be perfect, one per line is enough.
                </div>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* ---------- BOTTOM PLAYER ---------- */}
      {playerMeta && (
        <div className="fixed bottom-0 inset-x-0 z-50 bg-[#181818]/97 backdrop-blur border-t border-white/10 anim-fade-up">
          <div className="flex items-center gap-3 px-3 md:px-4 py-2.5 max-w-[1800px] mx-auto">
            <div className="w-12 h-12 rounded overflow-hidden bg-zinc-800 shrink-0 hidden sm:block"><CoverBox url={playerMeta.coverUrl} name={playerMeta.title} iconSize={18} className="w-12 h-12" /></div>
            <div className="min-w-0 w-44 hidden md:block">
              <p className="truncate text-[13px] font-semibold">{playerMeta.title}</p>
              <p className="truncate text-[11px] text-zinc-400">{playerMeta.artist}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button onClick={() => audioRef.current && (audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - 10))} className="text-zinc-400 hover:text-white p-1 hidden sm:block" title="Back 10s"><SkipBack size={18} /></button>
              <button onClick={() => { const a = audioRef.current; if (!a) return; if (a.paused) a.play().catch(() => {}); else a.pause(); }} className="w-9 h-9 rounded-full bg-white text-black grid place-items-center hover:scale-105 transition">{isPlaying ? <Pause size={17} className="fill-current" /> : <Play size={17} className="fill-current ml-0.5" />}</button>
              <button onClick={() => audioRef.current && (audioRef.current.currentTime = Math.min(dur || 0, audioRef.current.currentTime + 10))} className="text-zinc-400 hover:text-white p-1 hidden sm:block" title="Forward 10s"><SkipForward size={18} /></button>
            </div>
            <span className="text-[11px] text-zinc-400 tabular-nums w-8 text-right">{fmtMs(progress * 1000)}</span>
            <input type="range" min={0} max={Math.max(dur || 1, 1)} step={0.1} value={progress} onChange={(e) => { const v = parseFloat(e.target.value); if (audioRef.current) audioRef.current.currentTime = v; setProgress(v); }} className="player-range flex-1 min-w-[60px]" />
            <span className="text-[11px] text-zinc-400 tabular-nums w-8">{fmtMs((dur || 0) * 1000)}</span>
            <span className="hidden lg:inline-flex text-[10px] font-bold tracking-wide text-zinc-500 uppercase shrink-0">30s preview{isPlayAll ? " • play-all" : ""}</span>
            <button onClick={() => { audioRef.current?.pause(); playAllRef.current = false; setIsPlayAll(false); setPlayerMeta(null); setPlayingKey(null); }} className="text-zinc-400 hover:text-white p-1 shrink-0"><X size={17} /></button>
          </div>
        </div>
      )}

      {/* ---------- SPOTIFY MODAL ---------- */}
      {spotifyOpen && (
        <div className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm grid place-items-center px-3 overflow-y-auto py-6" onClick={() => setSpotifyOpen(false)}>
          <div className="w-full max-w-lg rounded-3xl bg-[#181818] border border-white/10 shadow-2xl p-5 md:p-7 anim-fade-up" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3">
              <span className="w-11 h-11 rounded-full bg-[#1DB954] grid place-items-center shrink-0"><Link2 size={20} className="text-black" /></span>
              <div className="flex-1 min-w-0">
                <h2 className="text-xl font-black leading-tight">Port a Spotify playlist</h2>
                <p className="text-[13px] text-zinc-400 mt-1 leading-relaxed">Paste a <b className="text-zinc-200">public</b> Spotify playlist (or album) link. Songs, cover art &amp; 30s previews come over — then expand each song&apos;s Notion to add your comments.</p>
              </div>
              <button onClick={() => setSpotifyOpen(false)} className="text-zinc-400 hover:text-white"><X size={20} /></button>
            </div>

            <div className="grid grid-cols-2 gap-2 mt-5">
              <button onClick={() => setSpotifyMode("create")} className={`rounded-2xl border p-3 text-left transition ${spotifyMode === "create" ? "border-[#1DB954] bg-[#1DB954]/10" : "border-white/12 bg-white/[0.04] hover:border-white/30"}`}>
                <p className="font-bold text-sm">✨ New playlist</p><p className="text-[11px] text-zinc-400 mt-1 leading-snug">Create a fake playlist using Spotify&apos;s name &amp; cover</p>
              </button>
              <button onClick={() => setSpotifyMode("append")} className={`rounded-2xl border p-3 text-left transition ${spotifyMode === "append" ? "border-[#1DB954] bg-[#1DB954]/10" : "border-white/12 bg-white/[0.04] hover:border-white/30"}`}>
                <p className="font-bold text-sm">➕ Append to current</p><p className="text-[11px] text-zinc-400 mt-1 leading-snug">Add to “{playlist?.name || "this playlist"}”</p>
              </button>
            </div>

            <label className="block mt-4">
              <span className="text-[12px] font-bold text-zinc-300">Spotify playlist link</span>
              <input value={spotifyUrlInput} onChange={(e) => { setSpotifyUrlInput(e.target.value); setSpotifyError(""); setSpotifyResult(null); }} onKeyDown={(e) => e.key === "Enter" && runSpotifyImport()} placeholder="https://open.spotify.com/playlist/37i9dQZF1DX…" className="mt-1.5 w-full rounded-xl bg-black/50 border border-white/15 focus:border-[#1DB954] outline-none px-3.5 py-3 text-sm" />
            </label>
            <div className="flex flex-wrap gap-1.5 mt-2.5">
              <span className="text-[11px] text-zinc-500 py-1">Try:</span>
              <button onClick={() => setSpotifyUrlInput("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M")} className="text-[11px] font-semibold bg-white/[0.08] hover:bg-white/[0.16] rounded-full px-2.5 py-1">Today&apos;s Top Hits ↗</button>
            </div>

            {spotifyError && <p className="mt-4 text-[13px] leading-relaxed text-red-200 bg-red-500/10 border border-red-400/30 rounded-xl px-3.5 py-3">{spotifyError}<br /><button className="underline font-semibold text-white mt-1" onClick={() => { setSpotifyOpen(false); setDrawerOpen(true); setDrawerTab("paste"); }}>Use Paste-list import instead →</button></p>}
            {spotifyResult && <p className="mt-4 text-[13px] leading-relaxed text-emerald-100 bg-[#1DB954]/12 border border-[#1DB954]/40 rounded-xl px-3.5 py-3 flex gap-2"><Check size={16} className="text-[#1DB954] shrink-0 mt-0.5" /><span>{spotifyResult}</span></p>}

            <div className="flex gap-2 mt-5">
              <button disabled={spotifyBusy || !spotifyUrlInput.trim()} onClick={runSpotifyImport} className="flex-1 rounded-full bg-[#1DB954] hover:bg-[#1ed760] disabled:opacity-40 text-black font-bold text-sm py-3 inline-flex items-center justify-center gap-2">
                {spotifyBusy ? <><Loader2 size={16} className="animate-spin" /> Porting songs…</> : <><Link2 size={16} /> {spotifyMode === "create" ? "Create & import songs" : "Import into this playlist"}</>}
              </button>
              <button onClick={() => setSpotifyOpen(false)} className="rounded-full bg-white/[0.09] hover:bg-white/[0.16] font-bold text-sm px-5 py-3">Cancel</button>
            </div>
            <p className="text-[11px] text-zinc-600 mt-3 leading-relaxed">This site has no server of its own, so the public playlist page is fetched through a relay service — if that relay is busy or down the import fails, and Paste-list is the fallback. Only the first part of a very long playlist comes through (roughly 50–100 songs). Private playlists can&apos;t be read, and nothing ever logs into your Spotify account.</p>
          </div>
        </div>
      )}

      {/* ---------- EDIT TRACK MODAL ---------- */}
      {editTrack && (
        <div className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm grid place-items-center px-3 overflow-y-auto py-6" onClick={() => setEditTrack(null)}>
          <div className="w-full max-w-md rounded-3xl bg-[#181818] border border-white/10 shadow-2xl p-6 anim-fade-up" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded overflow-hidden bg-zinc-800 shrink-0"><CoverBox url={editForm.coverUrl || editTrack.coverUrl} name={editForm.title || "?"} iconSize={18} className="w-12 h-12" /></div>
              <div><h2 className="font-black text-lg leading-tight">Edit song</h2><p className="text-xs text-zinc-500">Fix details or attach a preview link</p></div>
              <button onClick={() => setEditTrack(null)} className="ml-auto text-zinc-400 hover:text-white"><X size={19} /></button>
            </div>
            <div className="space-y-3 mt-5">
              {([["title", "Title"], ["artist", "Artist"], ["album", "Album"], ["previewUrl", "Preview link (mp3 / audio URL)"], ["coverUrl", "Cover image URL (square)"], ["duration", "Duration  e.g. 3:24"]] as const).map(([k, label]) => (
                <label key={k} className="block"><span className="text-[12px] font-bold text-zinc-300">{label}</span>
                  <input value={(editForm as any)[k]} onChange={(e) => setEditForm({ ...editForm, [k]: e.target.value })} className="mt-1 w-full rounded-lg bg-black/40 border border-white/12 focus:border-[#1DB954] outline-none px-3 py-2.5 text-sm" />
                </label>
              ))}
              {editForm.previewUrl.trim() && <button onClick={() => togglePreview(editForm.previewUrl.trim(), { title: editForm.title, artist: editForm.artist, coverUrl: editForm.coverUrl || null, key: `edit-${editTrack.id}` })} className="inline-flex items-center gap-1.5 text-xs font-bold rounded-full bg-white/10 hover:bg-[#1DB954] hover:text-black px-3.5 py-1.5"><Play size={12} className="fill-current" /> Test this preview link</button>}
            </div>
            <div className="flex gap-2 mt-6">
              <button onClick={saveEditTrack} className="flex-1 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black font-bold text-sm py-2.5">Save changes</button>
              <button onClick={() => setEditTrack(null)} className="rounded-full bg-white/[0.09] hover:bg-white/[0.16] font-bold text-sm px-5 py-2.5">Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- PLAYLIST COVER CROP ---------- */}
      {coverDraft && (
        <div className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm grid place-items-center px-3 overflow-y-auto py-6" onClick={() => !coverSaving && setCoverDraft(null)}>
          <div className="w-full max-w-lg rounded-3xl bg-[#181818] border border-white/10 shadow-2xl p-5 md:p-6 anim-fade-up" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3">
              <div className="flex-1 min-w-0">
                <h2 className="text-xl font-black leading-tight">Reframe playlist cover</h2>
                <p className="text-[13px] text-zinc-400 mt-1">Adjust the crop for “{coverDraft.playlistName}”.</p>
              </div>
              <button onClick={() => setCoverDraft(null)} disabled={coverSaving} aria-label="Close crop editor" className="text-zinc-400 hover:text-white disabled:opacity-50"><X size={20} /></button>
            </div>

            <div role="img" aria-label="Cover crop preview" className="w-full max-w-[360px] aspect-square mx-auto mt-5 rounded-xl overflow-hidden bg-black" style={cropPreviewStyle(coverDraft)} />

            <div className="space-y-4 mt-5">
              <label className="block">
                <span className="flex justify-between text-[12px] font-bold text-zinc-300"><span>Zoom</span><span>{coverDraft.zoom.toFixed(1)}×</span></span>
                <input aria-label="Cover zoom" type="range" min="1" max="3" step="0.05" value={coverDraft.zoom} onChange={(e) => setCoverDraft((draft) => draft ? { ...draft, zoom: Number(e.target.value) } : draft)} className="mt-2 w-full accent-[#1DB954]" />
              </label>
              <label className="block">
                <span className="flex justify-between text-[12px] font-bold text-zinc-300"><span>Horizontal position</span><span>{coverDraft.x}%</span></span>
                <input aria-label="Horizontal crop position" type="range" min="0" max="100" step="1" value={coverDraft.x} disabled={coverDraft.image.naturalWidth <= Math.min(coverDraft.image.naturalWidth, coverDraft.image.naturalHeight) / coverDraft.zoom} onChange={(e) => setCoverDraft((draft) => draft ? { ...draft, x: Number(e.target.value) } : draft)} className="mt-2 w-full accent-[#1DB954] disabled:opacity-40" />
              </label>
              <label className="block">
                <span className="flex justify-between text-[12px] font-bold text-zinc-300"><span>Vertical position</span><span>{coverDraft.y}%</span></span>
                <input aria-label="Vertical crop position" type="range" min="0" max="100" step="1" value={coverDraft.y} disabled={coverDraft.image.naturalHeight <= Math.min(coverDraft.image.naturalWidth, coverDraft.image.naturalHeight) / coverDraft.zoom} onChange={(e) => setCoverDraft((draft) => draft ? { ...draft, y: Number(e.target.value) } : draft)} className="mt-2 w-full accent-[#1DB954] disabled:opacity-40" />
              </label>
            </div>

            <div className="flex gap-2 mt-6">
              <button onClick={saveCoverCrop} disabled={coverSaving} className="flex-1 rounded-full bg-[#1DB954] hover:bg-[#1ed760] disabled:opacity-50 text-black font-bold text-sm py-2.5">{coverSaving ? "Saving…" : "Save cover"}</button>
              <button onClick={() => setCoverDraft(null)} disabled={coverSaving} className="rounded-full bg-white/[0.09] hover:bg-white/[0.16] disabled:opacity-50 font-bold text-sm px-5 py-2.5">Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- DELETE PLAYLIST ---------- */}
      {confirmDeletePl && playlist && (
        <div className="fixed inset-0 z-[80] bg-black/80 grid place-items-center px-3" onClick={() => setConfirmDeletePl(false)}>
          <div className="w-full max-w-sm rounded-3xl bg-[#181818] border border-white/10 p-6 text-center anim-fade-up" onClick={(e) => e.stopPropagation()}>
            <Trash2 size={30} className="text-red-400 mx-auto" />
            <h2 className="font-black text-lg mt-3">Delete “{playlist.name}”?</h2>
            <p className="text-sm text-zinc-400 mt-1.5">This removes the playlist and all its songs &amp; notions. This can&apos;t be undone.</p>
            <div className="flex gap-2 mt-5">
              <button onClick={deletePlaylist} className="flex-1 rounded-full bg-red-500 hover:bg-red-400 text-white font-bold text-sm py-2.5">Yes, delete</button>
              <button onClick={() => setConfirmDeletePl(false)} className="flex-1 rounded-full bg-white/[0.09] hover:bg-white/[0.16] font-bold text-sm py-2.5">Keep it</button>
            </div>
          </div>
        </div>
      )}

      {/* toast */}
      {toast && <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[90] bg-[#1DB954] text-black font-bold text-[13px] rounded-full pl-3 pr-4 py-2.5 shadow-2xl flex items-center gap-2 anim-fade-up max-w-[92vw]"><span className="w-5 h-5 rounded-full bg-black text-[#1DB954] grid place-items-center shrink-0"><Check size={12} /></span><span className="truncate">{toast}</span></div>}
    </div>
  );
}
