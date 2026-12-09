import { pgTable, uuid, text, integer, boolean, timestamp, index } from "drizzle-orm/pg-core";

export const playlists = pgTable("playlists", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  coverUrl: text("cover_url"),
  spotifyUrl: text("spotify_url"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const tracks = pgTable(
  "tracks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    playlistId: uuid("playlist_id")
      .notNull()
      .references(() => playlists.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    artist: text("artist").notNull().default("Unknown artist"),
    album: text("album").notNull().default(""),
    coverUrl: text("cover_url"),
    previewUrl: text("preview_url"),
    durationMs: integer("duration_ms"),
    notion: text("notion").notNull().default(""),
    notionOpen: boolean("notion_open").notNull().default(false),
    source: text("source").notNull().default("manual"),
    spotifyId: text("spotify_id"),
    orderIndex: integer("order_index").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("tracks_playlist_idx").on(t.playlistId)]
);

export type Playlist = typeof playlists.$inferSelect;
export type Track = typeof tracks.$inferSelect;
