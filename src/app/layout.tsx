import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Fakeify — Fake Playlist Studio for Projects",
  description: "Build a Spotify-style fake playlist: 1:1 covers, searchable songs with previews, per-song notions, and Spotify playlist import.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-100 text-slate-900 antialiased">{children}</body>
    </html>
  );
}
