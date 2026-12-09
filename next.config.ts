import type { NextConfig } from "next";

/* Two ways to build this app:

   - default            → a normal Next.js server build (`next start`), used by server-based previews.
   - STATIC_EXPORT=true → plain static files in ./out, for GitHub Pages or any static host.
                          This is what .github/workflows/deploy.yml runs.

   The app itself is identical in both: it has no server-side logic, and playlists are stored
   in the visitor's browser. */
const staticExport = process.env.STATIC_EXPORT === "true";

/* GitHub project sites are served from https://<user>.github.io/<repo>/, so every asset URL
   needs the "/<repo>" prefix. The deploy workflow passes it in; it is empty for user sites
   (<user>.github.io) and custom domains. */
const basePath = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/+$/, "");

const nextConfig: NextConfig = {
  ...(staticExport ? { output: "export" as const } : {}),
  ...(basePath ? { basePath } : {}),
};

export default nextConfig;
