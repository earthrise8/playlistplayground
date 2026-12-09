import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { PDFFont, PDFImage } from "pdf-lib";

export type PdfPlaylist = {
  name: string;
  description: string;
  coverUrl: string | null;
  spotifyUrl: string | null;
  createdAt: Date | string;
};

export type PdfTrack = {
  title: string;
  artist: string;
  album: string;
  notion: string;
  durationMs: number | null;
  source: string;
};

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 48;

const INK = rgb(0.07, 0.07, 0.07);
const WHITE = rgb(1, 1, 1);
const GREEN = rgb(0.114, 0.725, 0.329);
const GREY = rgb(0.45, 0.45, 0.45);
const SOFT = rgb(0.55, 0.55, 0.55);
const BODY = rgb(0.24, 0.25, 0.27);
const BOX_BG = rgb(0.965, 0.968, 0.972);
const LINE = rgb(0.85, 0.85, 0.85);

/* --- text sanitising: PDF standard fonts are WinAnsi-only --- */
const PUNCT: Record<string, string> = {
  "\u2014": "-", "\u2013": "-", "\u2018": "'", "\u2019": "'",
  "\u201C": '"', "\u201D": '"', "\u2026": "...", "\u00A0": " ",
  "\u2022": "*", "\u00B7": "-", "\u2010": "-", "\u2011": "-",
  "\u00AD": "", "\u200B": "", "\uFEFF": "",
};
function sanitize(input: string): string {
  let out = "";
  for (const ch of input.replace(/\s+/g, " ").trim()) {
    const code = ch.codePointAt(0)!;
    if (PUNCT[ch] !== undefined) { out += PUNCT[ch]; continue; }
    if (code <= 0x7e) { out += ch; continue; }
    if (code >= 0xa0 && code <= 0xff && ![0x81, 0x8d, 0x8f, 0x90, 0x9d].includes(code)) { out += ch; continue; }
    /* drop emoji / symbols outside the font's charset */
  }
  return out.replace(/\s+/g, " ").trim();
}

function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const clean = sanitize(text);
  if (!clean) return [];
  const lines: string[] = [];
  for (const paragraph of clean.split("\n")) {
    const words = paragraph.split(" ").filter(Boolean);
    if (!words.length) { lines.push(""); continue; }
    let line = "";
    for (let w of words) {
      while (font.widthOfTextAtSize(w, size) > maxWidth && w.length > 1) {
        let cut = w.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > maxWidth) cut--;
        if (line) { lines.push(line); line = ""; }
        lines.push(w.slice(0, cut));
        w = w.slice(cut);
      }
      const test = line ? `${line} ${w}` : w;
      if (line && font.widthOfTextAtSize(test, size) > maxWidth) { lines.push(line); line = w; }
      else line = test;
    }
    if (line) lines.push(line);
  }
  return lines;
}

function truncate(text: string, font: PDFFont, size: number, maxWidth: number): string {
  const clean = sanitize(text);
  if (font.widthOfTextAtSize(clean, size) <= maxWidth) return clean;
  let t = clean;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, size) > maxWidth) t = t.slice(0, -1);
  return `${t}...`;
}

function fmtDuration(ms: number | null): string {
  if (!ms) return "";
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
function fmtTotal(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} hr ${m % 60} min`;
}

async function loadImage(url: string | null): Promise<{ bytes: Uint8Array; kind: "jpg" | "png" } | null> {
  if (!url) return null;
  try {
    let bytes: Uint8Array;
    if (url.startsWith("data:")) {
      const binary = atob(url.slice(url.indexOf(",") + 1));
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    } else {
      /* This runs in the browser, so a remote cover can only be read if its host allows
         cross-origin requests. If it doesn't, the fetch throws and the PDF gets the placeholder. */
      const res = await fetch(url);
      if (!res.ok) return null;
      bytes = new Uint8Array(await res.arrayBuffer());
    }
    if (bytes.length < 4) return null;
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return { bytes, kind: "jpg" };
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { bytes, kind: "png" };
    return null;
  } catch {
    return null;
  }
}

export async function buildPlaylistPdf(playlist: PdfPlaylist, tracks: PdfTrack[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  doc.setTitle(`${playlist.name} - Fakeify playlist`);
  doc.setCreator("Fakeify - fake playlist studio");
  doc.setProducer("Fakeify");

  let coverImage: PDFImage | null = null;
  const img = await loadImage(playlist.coverUrl);
  if (img) {
    try { coverImage = img.kind === "jpg" ? await doc.embedJpg(img.bytes) : await doc.embedPng(img.bytes); } catch { coverImage = null; }
  }

  const pages: ReturnType<PDFDocument["addPage"]>[] = [];
  let page = doc.addPage([PAGE_W, PAGE_H]);
  pages.push(page);
  let y = PAGE_H - M;

  const footer = (p: typeof page, pageNo: number, total: number) => {
    p.drawLine({ start: { x: M, y: M + 12 }, end: { x: PAGE_W - M, y: M + 12 }, thickness: 0.6, color: LINE });
    p.drawText("Fakeify - fake playlist studio | made for project use", { x: M, y: M - 2, size: 7.5, font: regular, color: SOFT });
    const label = `Page ${pageNo} of ${total}`;
    p.drawText(label, { x: PAGE_W - M - regular.widthOfTextAtSize(label, 7.5), y: M - 2, size: 7.5, font: regular, color: SOFT });
  };

  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    pages.push(page);
    y = PAGE_H - M;
  };

  /* ---------------- header band ---------------- */
  const bandH = 132;
  page.drawRectangle({ x: 0, y: PAGE_H - bandH, width: PAGE_W, height: bandH, color: INK });
  page.drawRectangle({ x: 0, y: PAGE_H - bandH, width: PAGE_W, height: 4, color: GREEN });
  page.drawText("FAKEIFY", { x: M, y: PAGE_H - 42, size: 9, font: bold, color: GREEN });

  const titleLines = wrap(playlist.name, bold, 27, PAGE_W - M * 2);
  let ty = PAGE_H - 74;
  for (const l of titleLines.slice(0, 2)) {
    page.drawText(l, { x: M, y: ty, size: 27, font: bold, color: WHITE });
    ty -= 30;
  }

  const notionCount = tracks.filter((t) => t.notion.trim()).length;
  const totalMs = tracks.reduce((s, t) => s + (t.durationMs || 0), 0);
  const meta = [
    "FAKE PLAYLIST",
    `${tracks.length} song${tracks.length === 1 ? "" : "s"}`,
    fmtTotal(totalMs),
    `${notionCount}/${tracks.length} notions written`,
  ].join("   *   ");
  page.drawText(sanitize(meta), { x: M, y: PAGE_H - bandH + 18, size: 8.5, font: regular, color: rgb(0.75, 0.75, 0.75) });

  y = PAGE_H - bandH - 26;

  /* ---------------- cover + description ---------------- */
  const coverSize = 118;
  const coverX = M;
  const coverY = y - coverSize;
  if (coverImage) {
    page.drawImage(coverImage, { x: coverX, y: coverY, width: coverSize, height: coverSize });
  } else {
    page.drawRectangle({ x: coverX, y: coverY, width: coverSize, height: coverSize, color: rgb(0.14, 0.18, 0.16) });
    const ini = sanitize(playlist.name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "FM");
    page.drawText(ini, { x: coverX + coverSize / 2 - bold.widthOfTextAtSize(ini, 30) / 2, y: coverY + coverSize / 2 - 10, size: 30, font: bold, color: rgb(0.85, 0.85, 0.85) });
    page.drawText("1:1 COVER", { x: coverX + coverSize / 2 - regular.widthOfTextAtSize("1:1 COVER", 6.5) / 2, y: coverY + 12, size: 6.5, font: regular, color: rgb(0.6, 0.6, 0.6) });
  }
  page.drawRectangle({ x: coverX, y: coverY, width: coverSize, height: coverSize, borderWidth: 0.6, borderColor: LINE });

  const textX = coverX + coverSize + 22;
  const textW = PAGE_W - M - textX;
  const descLines = wrap(playlist.description, regular, 10.5, textW).slice(0, 6);
  let dy = y - 14;
  if (descLines.length) {
    page.drawText("ABOUT THIS FAKE PLAYLIST", { x: textX, y: dy, size: 7.5, font: bold, color: GREEN });
    dy -= 15;
    for (const l of descLines) {
      page.drawText(l, { x: textX, y: dy, size: 10.5, font: regular, color: BODY });
      dy -= 14;
    }
  } else {
    page.drawText("ABOUT THIS FAKE PLAYLIST", { x: textX, y: dy, size: 7.5, font: bold, color: GREEN });
    dy -= 15;
    page.drawText("No description added.", { x: textX, y: dy, size: 10.5, font: italic, color: SOFT });
    dy -= 14;
  }

  const created = new Date(playlist.createdAt);
  const createdLabel = `Created ${created.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`;
  page.drawText(sanitize(createdLabel), { x: textX, y: dy - 2, size: 8.5, font: regular, color: SOFT });
  if (playlist.spotifyUrl) {
    const link = truncate(`Ported from Spotify: ${playlist.spotifyUrl}`, regular, 8.5, textW);
    page.drawText(sanitize(link), { x: textX, y: dy - 15, size: 8.5, font: regular, color: GREEN });
  }

  y = Math.min(coverY, dy - 26);

  /* ---------------- stats strip ---------------- */
  const stats: [string, string][] = [
    ["SONGS", String(tracks.length)],
    ["RUNTIME", fmtTotal(totalMs)],
    ["NOTIONS WRITTEN", `${notionCount} of ${tracks.length}`],
    ["EXPORTED", new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })],
  ];
  const colW = (PAGE_W - M * 2) / stats.length;
  stats.forEach(([label, value], i) => {
    const x = M + i * colW;
    page.drawText(label, { x, y, size: 7, font: bold, color: SOFT });
    page.drawText(sanitize(value), { x, y: y - 15, size: 12.5, font: bold, color: INK });
    if (i > 0) page.drawLine({ start: { x: x - 10, y: y - 4 }, end: { x: x - 10, y: y - 18 }, thickness: 0.5, color: LINE });
  });

  y -= 40;
  page.drawLine({ start: { x: M, y }, end: { x: PAGE_W - M, y }, thickness: 0.6, color: LINE });
  y -= 22;

  /* ---------------- tracklist ---------------- */
  page.drawText("TRACKLIST", { x: M, y, size: 9, font: bold, color: GREEN });
  y -= 8;
  page.drawLine({ start: { x: M, y }, end: { x: PAGE_W - M, y }, thickness: 0.6, color: LINE });
  y -= 20;

  if (!tracks.length) {
    page.drawText("This playlist has no songs yet.", { x: M, y, size: 11, font: italic, color: SOFT });
    y -= 20;
  }

  tracks.forEach((t, i) => {
    const num = String(i + 1);
    const dur = fmtDuration(t.durationMs);
    const durW = dur ? regular.widthOfTextAtSize(dur, 9) + 12 : 0;
    const titleMax = PAGE_W - M * 2 - 30 - durW;
    const title = truncate(t.title, bold, 12, titleMax - 60);
    const artistPart = t.artist ? ` - ${truncate(t.artist, regular, 10, titleMax - bold.widthOfTextAtSize(title, 12) - 14)}` : "";

    const notionText = t.notion.trim();
    const notionLines = notionText ? wrap(notionText, regular, 10, PAGE_W - M * 2 - 52) : [];
    const boxH = notionLines.length ? 20 + notionLines.length * 13.5 + 10 : 34;
    const blockH = 20 + (t.album ? 13 : 0) + boxH + 16;

    if (y - blockH < M + 26) newPage();

    page.drawText(num, { x: M, y, size: 11, font: bold, color: GREEN });
    page.drawText(sanitize(title), { x: M + 30, y, size: 12, font: bold, color: INK });
    const titleW = bold.widthOfTextAtSize(sanitize(title), 12);
    if (artistPart) page.drawText(sanitize(artistPart), { x: M + 30 + titleW + 5, y, size: 10, font: regular, color: GREY });
    if (dur) page.drawText(dur, { x: PAGE_W - M - regular.widthOfTextAtSize(dur, 9), y: y + 1, size: 9, font: regular, color: SOFT });
    y -= 15;

    if (t.album) {
      page.drawText(sanitize(truncate(t.album, regular, 9, PAGE_W - M * 2 - 40)), { x: M + 30, y, size: 9, font: regular, color: SOFT });
      y -= 13;
    }

    /* notion block */
    const boxX = M + 30;
    const boxW = PAGE_W - M - boxX;
    const boxTop = y + 4;
    page.drawRectangle({ x: boxX, y: boxTop - boxH, width: boxW, height: boxH, color: BOX_BG });
    page.drawRectangle({ x: boxX, y: boxTop - boxH, width: 3, height: boxH, color: GREEN });
    let ny = boxTop - 14;
    page.drawText("WHY THIS SONG IS HERE", { x: boxX + 14, y: ny, size: 7, font: bold, color: GREEN });
    ny -= 13;
    if (notionLines.length) {
      for (const l of notionLines) {
        page.drawText(l, { x: boxX + 14, y: ny, size: 10, font: regular, color: BODY });
        ny -= 13.5;
      }
    } else {
      page.drawText("No notion written for this song yet.", { x: boxX + 14, y: ny, size: 9.5, font: italic, color: SOFT });
    }
    y = boxTop - boxH - 16;
  });

  /* ---------------- footers (now that page count is known) ---------------- */
  const total = pages.length;
  pages.forEach((p, i) => footer(p, i + 1, total));

  return doc.save();
}
