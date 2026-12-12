-- Dune Music Cloudflare D1 Schema

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  session_token_hash TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT 'Desert Listener',
  role TEXT NOT NULL DEFAULT 'listener',
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tracks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  album TEXT NOT NULL DEFAULT 'Single',
  genre TEXT NOT NULL DEFAULT 'Ambient',
  mood TEXT NOT NULL DEFAULT 'Warm',
  tags_json TEXT NOT NULL DEFAULT '[]',
  duration_sec REAL NOT NULL DEFAULT 0,
  bpm INTEGER DEFAULT NULL,
  audio_key TEXT NOT NULL,
  audio_mime TEXT NOT NULL,
  audio_size INTEGER NOT NULL,
  bitrate_kbps INTEGER NOT NULL DEFAULT 192,
  cover_key TEXT DEFAULT NULL,
  cover_mime TEXT DEFAULT NULL,
  cover_palette TEXT NOT NULL DEFAULT '#D8C7AE',
  uploader_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  is_seed INTEGER NOT NULL DEFAULT 0,
  play_count INTEGER NOT NULL DEFAULT 0,
  complete_count INTEGER NOT NULL DEFAULT 0,
  skip_count INTEGER NOT NULL DEFAULT 0,
  favorite_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tracks_status_created ON tracks(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tracks_genre ON tracks(genre);
CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist);
CREATE INDEX IF NOT EXISTS idx_tracks_play_count ON tracks(play_count DESC);

CREATE TABLE IF NOT EXISTS favorites (
  user_id TEXT NOT NULL,
  track_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, track_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS playlists (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS playlist_tracks (
  playlist_id TEXT NOT NULL,
  track_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (playlist_id, track_id),
  FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
  FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS play_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  track_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK(event_type IN ('play', 'progress', 'complete', 'skip')),
  listened_sec REAL NOT NULL DEFAULT 0,
  duration_sec REAL NOT NULL DEFAULT 0,
  completion_ratio REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_play_events_track_created ON play_events(track_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_play_events_user_created ON play_events(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS lock_states (
  scope TEXT PRIMARY KEY CHECK(scope IN ('global', 'dashboard')),
  enabled INTEGER NOT NULL DEFAULT 0,
  passcode_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  is_default_passcode INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  cooldown_seconds INTEGER NOT NULL DEFAULT 60,
  locked_until INTEGER NOT NULL DEFAULT 0,
  auto_lock_minutes INTEGER NOT NULL DEFAULT 0,
  pause_on_lock INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS lock_sessions (
  token_hash TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK(scope IN ('global', 'dashboard')),
  user_id TEXT NOT NULL,
  unlocked_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lock_sessions_expires ON lock_sessions(expires_at);

CREATE TABLE IF NOT EXISTS algorithm_settings (
  id TEXT PRIMARY KEY,
  velocity_weight REAL NOT NULL DEFAULT 0.42,
  completion_weight REAL NOT NULL DEFAULT 0.28,
  favorite_weight REAL NOT NULL DEFAULT 0.20,
  freshness_weight REAL NOT NULL DEFAULT 0.30,
  similarity_genre_weight REAL NOT NULL DEFAULT 0.35,
  similarity_mood_weight REAL NOT NULL DEFAULT 0.30,
  similarity_artist_weight REAL NOT NULL DEFAULT 0.20,
  similarity_bpm_weight REAL NOT NULL DEFAULT 0.15,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  id TEXT PRIMARY KEY,
  uploads_enabled INTEGER NOT NULL DEFAULT 1,
  app_name TEXT NOT NULL DEFAULT 'Dune',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at INTEGER NOT NULL
);
