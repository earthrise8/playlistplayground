# Fakeify — fake playlist studio

A Spotify-style playlist mock-up tool for projects: 1:1 covers, searchable songs with previews,
a per-song "notion" explaining why each song is there, a presentation mode and PDF export.

It is a **static website**: no server, no database, no accounts. It can be hosted for free on
GitHub Pages.

## Where playlists live (read this first)

Playlists are saved **in the browser they were made in** (IndexedDB). That means:

- Nothing is uploaded. Other people, and your other devices, cannot see your playlists.
- Someone who opens your site sees the **starter content** (below), not what is in your browser.
- Clearing site data / browsing history for the site deletes them. Safari can also clear a
  site's storage after about 6 days without a visit.
- **Export backup** (sidebar, or the ⋯ menu) downloads everything as one `.json` file;
  **Import backup** loads such a file on any device. Imported playlists are added as new
  playlists — nothing already there is overwritten.

To hand work in, use **Present → Download PDF**.

## Put it on GitHub Pages

1. Create a repository on GitHub and push this project to it (branch `main`).
2. In the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Push a commit (or **Actions → Deploy to GitHub Pages → Run workflow**).
4. When the run is green the site is at `https://<your-username>.github.io/<repo-name>/`.

The workflow is `.github/workflows/deploy.yml`. It works out the `/<repo-name>` prefix by
itself, so project sites, `<username>.github.io` sites and custom domains need no changes.

If step 2 is skipped the run fails at "Setup Pages" — switch the source to GitHub Actions and
re-run it.

## Showing a playlist to everyone who visits

`src/data/starter.json` is what a browser gets on its **first** visit. It uses the same format
as a backup file, so to publish your own playlists:

1. Build them in the app.
2. **Export backup**.
3. Replace `src/data/starter.json` with that file, commit and push.

Notes:

- Anything in that file is public to every visitor.
- Starter content loads once per browser. A browser that has already opened the site keeps
  what it has; it will not pick up a newer `starter.json` (use Import backup for that).
- To ship an empty site, set `"playlists": []`.

## Spotify link import on a static site

Song search, previews and cover art are fetched straight from the browser and work everywhere.

"Import from Spotify" is different: browsers do not allow a website to read Spotify's pages,
and a static site has no server to do it instead. So the import goes through a **relay**:

- **Default:** a free public relay (allorigins). It is regularly down or busy, so the import
  can fail. When it does, the app says so and offers **Paste list** (one `Artist - Title` per
  line), which always works.
- **Reliable option:** host your own relay. `extras/spotify-relay-worker.js` is a ready-made
  Cloudflare Worker (free plan); setup steps are at the top of that file. Put its URL in a
  repository variable named `SPOTIFY_RELAY` and redeploy.

Only public playlists/albums can be read, and Spotify only exposes the first part of very long
playlists this way.

## Run or build it yourself

```bash
npm install
npm run dev            # http://localhost:3000

# the same static build GitHub Pages gets (output in ./out)
STATIC_EXPORT=true npx next build
```

On Windows PowerShell: `$env:STATIC_EXPORT="true"; npx next build`.

## Leftovers from the earlier server version

The first version of this app used a PostgreSQL database. `src/db/`, `drizzle.config.json` and
the `pg` / `drizzle-*` packages are no longer used by the app and can be deleted.
`src/app/api/health` is a trivial "is it up" check for server-based hosting; it is harmless on
GitHub Pages.
