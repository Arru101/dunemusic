-- Ensure feedback table exists (was previously created at runtime by seed.ts)
CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  user_name TEXT NOT NULL DEFAULT 'Desert Listener',
  category TEXT NOT NULL DEFAULT 'feature',
  rating INTEGER NOT NULL DEFAULT 5,
  message TEXT NOT NULL,
  context TEXT NOT NULL DEFAULT 'discover',
  status TEXT NOT NULL DEFAULT 'new',
  created_at INTEGER NOT NULL
);

-- Performance indexes for fast track lookup, streaming, and cascade deletes

-- Users: fast session token lookups (every API request hits this)
CREATE INDEX IF NOT EXISTS idx_users_session_token ON users(session_token_hash);
CREATE INDEX IF NOT EXISTS idx_users_last_seen ON users(last_seen_at);

-- Tracks: fast uploader lookups, full-text search helpers, streaming meta
CREATE INDEX IF NOT EXISTS idx_tracks_uploader ON tracks(uploader_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tracks_mood ON tracks(mood);
CREATE INDEX IF NOT EXISTS idx_tracks_status_updated ON tracks(status, updated_at DESC);

-- Play events: fast per-user history (smart queue) and per-track analytics
CREATE INDEX IF NOT EXISTS idx_play_events_user_track ON play_events(user_id, track_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_play_events_type ON play_events(event_type, created_at DESC);

-- Lock sessions: fast token + scope + user validation on every locked request
CREATE INDEX IF NOT EXISTS idx_lock_sessions_scope_user ON lock_sessions(scope, user_id, expires_at);

-- Playlists: fast user playlist listing
CREATE INDEX IF NOT EXISTS idx_playlists_user ON playlists(user_id, updated_at DESC);

-- Playlist tracks: fast track membership check
CREATE INDEX IF NOT EXISTS idx_playlist_tracks_track ON playlist_tracks(track_id);

-- Favorites: fast track-side favorite count validation
CREATE INDEX IF NOT EXISTS idx_favorites_track ON favorites(track_id);

-- Feedback: fast dashboard status filtering
CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback(created_at DESC);
