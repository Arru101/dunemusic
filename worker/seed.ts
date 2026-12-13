import type { Env } from './env';
import { hashPasscode } from './crypto';
import { SEED_PRESETS, synthesizeWavTrack } from './synth';

let schemaReady = false;
let seedReady = false;
let lastPruneAt = 0;

const INIT_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    session_token_hash TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL DEFAULT 'Desert Listener',
    role TEXT NOT NULL DEFAULT 'listener',
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tracks (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_tracks_status_created ON tracks(status, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_tracks_genre ON tracks(genre)`,
  `CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist)`,
  `CREATE INDEX IF NOT EXISTS idx_tracks_play_count ON tracks(play_count DESC)`,
  `CREATE TABLE IF NOT EXISTS favorites (
    user_id TEXT NOT NULL,
    track_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, track_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites(user_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS playlists (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS playlist_tracks (
    playlist_id TEXT NOT NULL,
    track_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (playlist_id, track_id)
  )`,
  `CREATE TABLE IF NOT EXISTS play_events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    track_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    listened_sec REAL NOT NULL DEFAULT 0,
    duration_sec REAL NOT NULL DEFAULT 0,
    completion_ratio REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_play_events_track_created ON play_events(track_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_play_events_user_created ON play_events(user_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS lock_states (
    scope TEXT PRIMARY KEY,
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
  )`,
  `CREATE TABLE IF NOT EXISTS lock_sessions (
    token_hash TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    user_id TEXT NOT NULL,
    unlocked_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_lock_sessions_expires ON lock_sessions(expires_at)`,
  `CREATE TABLE IF NOT EXISTS algorithm_settings (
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
  )`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    id TEXT PRIMARY KEY,
    uploads_enabled INTEGER NOT NULL DEFAULT 1,
    app_name TEXT NOT NULL DEFAULT 'Dune',
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS feedback (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    user_name TEXT NOT NULL DEFAULT 'Desert Listener',
    category TEXT NOT NULL DEFAULT 'feature',
    rating INTEGER NOT NULL DEFAULT 5,
    message TEXT NOT NULL,
    context TEXT NOT NULL DEFAULT 'discover',
    status TEXT NOT NULL DEFAULT 'new',
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback(created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    applied_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS r2_op_counters (
    month TEXT NOT NULL PRIMARY KEY,
    class_a INTEGER NOT NULL DEFAULT 0,
    class_b INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  )`,
];

export async function ensureSchemaAndSeed(env: Env): Promise<void> {
  if (schemaReady && seedReady) return;

  if (!schemaReady) {
    await env.DB.batch(INIT_STATEMENTS.map((sql) => env.DB.prepare(sql)));
    schemaReady = true;
  }

  const now = Date.now();

  // Ensure default algorithm settings
  await env.DB.prepare(
    `INSERT OR IGNORE INTO algorithm_settings (
      id, velocity_weight, completion_weight, favorite_weight, freshness_weight,
      similarity_genre_weight, similarity_mood_weight, similarity_artist_weight, similarity_bpm_weight, updated_at
    ) VALUES ('default', 0.42, 0.28, 0.20, 0.30, 0.35, 0.30, 0.20, 0.15, ?)`
  )
    .bind(now)
    .run();

  // Ensure default app settings
  await env.DB.prepare(
    `INSERT OR IGNORE INTO app_settings (id, uploads_enabled, app_name, updated_at) VALUES ('default', 1, 'Dune', ?)`
  )
    .bind(now)
    .run();

  // Ensure lock states exist (Global Lock enabled with '1241', Dashboard Lock enabled with 'arru')
  const existingLocks = await env.DB.prepare(`SELECT scope FROM lock_states`).all<{ scope: string }>();
  const scopes = new Set(existingLocks.results.map((r) => r.scope));

  const globalPasscode = env.GLOBAL_LOCK_PASSCODE;
  const dashPasscode = env.DASHBOARD_LOCK_PASSCODE;

  if (!globalPasscode || !dashPasscode) {
    throw new Error('GLOBAL_LOCK_PASSCODE and DASHBOARD_LOCK_PASSCODE must be set in environment secrets.');
  }

  if (!scopes.has('global')) {
    const globalHash = await hashPasscode(globalPasscode);
    await env.DB.prepare(
      `INSERT INTO lock_states (
        scope, enabled, passcode_hash, salt, is_default_passcode,
        failed_attempts, max_attempts, cooldown_seconds, locked_until,
        auto_lock_minutes, pause_on_lock, updated_at
      ) VALUES ('global', 1, ?, ?, 0, 0, 5, 45, 0, 0, 1, ?)`
    )
      .bind(globalHash.hash, globalHash.salt, now)
      .run();
  }

  if (!scopes.has('dashboard')) {
    const dashHash = await hashPasscode(dashPasscode);
    await env.DB.prepare(
      `INSERT INTO lock_states (
        scope, enabled, passcode_hash, salt, is_default_passcode,
        failed_attempts, max_attempts, cooldown_seconds, locked_until,
        auto_lock_minutes, pause_on_lock, updated_at
      ) VALUES ('dashboard', 1, ?, ?, 0, 0, 5, 60, 0, 15, 0, ?)`
    )
      .bind(dashHash.hash, dashHash.salt, now)
      .run();
  }

  // One-time idempotent migration for existing D1 DBs to enforce lock passcodes from env secrets
  const mig = await env.DB.prepare(`SELECT id FROM schema_migrations WHERE id = 'v3_locks_env_secrets'`).first();
  if (!mig) {
    // Only re-hash if the locks were not just freshly created above (avoids 4x PBKDF2 on cold start)
    const needsGlobal = scopes.has('global');
    const needsDash = scopes.has('dashboard');
    const hashes = await Promise.all([
      needsGlobal ? hashPasscode(globalPasscode) : Promise.resolve(null),
      needsDash ? hashPasscode(dashPasscode) : Promise.resolve(null),
    ]);
    const gHash = hashes[0];
    const dHash = hashes[1];
    const batch = [
      env.DB.prepare(`DELETE FROM lock_sessions`),
      env.DB.prepare(`INSERT INTO schema_migrations (id, applied_at) VALUES ('v3_locks_env_secrets', ?)`).bind(now),
    ];
    if (gHash) {
      batch.push(
        env.DB.prepare(
          `UPDATE lock_states SET enabled = 1, passcode_hash = ?, salt = ?, is_default_passcode = 0, failed_attempts = 0, locked_until = 0, updated_at = ? WHERE scope = 'global'`
        ).bind(gHash.hash, gHash.salt, now)
      );
    }
    if (dHash) {
      batch.push(
        env.DB.prepare(
          `UPDATE lock_states SET enabled = 1, passcode_hash = ?, salt = ?, is_default_passcode = 0, failed_attempts = 0, locked_until = 0, updated_at = ? WHERE scope = 'dashboard'`
        ).bind(dHash.hash, dHash.salt, now)
      );
    }
    await env.DB.batch(batch);
  }

  // Ensure starter catalog exists in D1 + R2
  const trackCountRow = await env.DB.prepare(`SELECT COUNT(*) as cnt FROM tracks`).first<{ cnt: number }>();
  if ((trackCountRow?.cnt ?? 0) === 0) {
    const seedPlays = [142, 98, 184, 76, 120, 64];
    const seedCompletes = [118, 82, 146, 67, 102, 54];
    const seedFavorites = [38, 29, 51, 24, 41, 19];

    for (let i = 0; i < SEED_PRESETS.length; i++) {
      const preset = SEED_PRESETS[i];
      const wavBytes = synthesizeWavTrack(preset);
      const audioKey = `tracks/${preset.id}.wav`;

      await env.MEDIA_BUCKET.put(audioKey, wavBytes, {
        httpMetadata: { contentType: 'audio/wav' },
      });

      const createdOffset = now - (SEED_PRESETS.length - i) * 1000 * 60 * 60 * 14;
      await env.DB.prepare(
        `INSERT INTO tracks (
          id, title, artist, album, genre, mood, tags_json, duration_sec, bpm,
          audio_key, audio_mime, audio_size, bitrate_kbps,
          cover_key, cover_mime, cover_palette, uploader_id, status, is_seed,
          play_count, complete_count, skip_count, favorite_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'audio/wav', ?, 352, NULL, NULL, ?, 'system-dune', 'published', 1, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          preset.id,
          preset.title,
          preset.artist,
          preset.album,
          preset.genre,
          preset.mood,
          JSON.stringify(preset.tags),
          preset.durationSec,
          preset.bpm,
          audioKey,
          wavBytes.byteLength,
          preset.palette[1],
          seedPlays[i],
          seedCompletes[i],
          Math.max(1, seedPlays[i] - seedCompletes[i] - 5),
          seedFavorites[i],
          createdOffset,
          createdOffset
        )
        .run();
    }
  }

  seedReady = true;
  await maybePruneDatabase(env);
}

export interface DbCleanupStats {
  expiredSessions: number;
  orphanedRows: number;
  prunedEvents: number;
  staleUsers: number;
  removedUnusedCovers: number;
}

/**
 * Keeps D1 + R2 clear and fast by removing expired lock sessions, orphaned rows,
 * aged play telemetry, idle transient user rows, and unused legacy SVG covers.
 */
export async function pruneDatabase(env: Env): Promise<DbCleanupStats> {
  const now = Date.now();
  const thirtyDaysAgo = now - 1000 * 60 * 60 * 24 * 30;
  const oneDayAgo = now - 1000 * 60 * 60 * 24;
  const sevenDaysAgo = now - 1000 * 60 * 60 * 24 * 7;

  const [sessionsRes, orphanFavRes, orphanPtRes, orphanEvtRes, oldEvtRes, staleUsersRes] = await env.DB.batch([
    env.DB.prepare(`DELETE FROM lock_sessions WHERE expires_at <= ?`).bind(now),
    env.DB.prepare(
      `DELETE FROM favorites WHERE track_id NOT IN (SELECT id FROM tracks) OR user_id NOT IN (SELECT id FROM users)`
    ),
    env.DB.prepare(
      `DELETE FROM playlist_tracks WHERE track_id NOT IN (SELECT id FROM tracks) OR playlist_id NOT IN (SELECT id FROM playlists)`
    ),
    env.DB.prepare(`DELETE FROM play_events WHERE track_id NOT IN (SELECT id FROM tracks)`),
    env.DB.prepare(
      `DELETE FROM play_events WHERE created_at < ? OR (event_type = 'progress' AND created_at < ?)`
    ).bind(thirtyDaysAgo, oneDayAgo),
    env.DB.prepare(
      `DELETE FROM users
       WHERE last_seen_at < ?
         AND id NOT IN (SELECT user_id FROM favorites)
         AND id NOT IN (SELECT user_id FROM playlists)
         AND id NOT IN (SELECT uploader_id FROM tracks)
         AND id NOT IN (SELECT user_id FROM feedback)
         AND id NOT IN (SELECT user_id FROM lock_sessions)`
    ).bind(sevenDaysAgo),
  ]);

  // Clear unused legacy R2 SVG covers & cover_key references (audio-only minimalist UI)
  let removedUnusedCovers = 0;
  try {
    const listed = await env.MEDIA_BUCKET.list({ prefix: 'covers/' });
    if (listed.objects.length > 0) {
      await Promise.all(listed.objects.map((o) => env.MEDIA_BUCKET.delete(o.key)));
      removedUnusedCovers = listed.objects.length;
    }
    await env.DB.prepare(`UPDATE tracks SET cover_key = NULL, cover_mime = NULL WHERE cover_key IS NOT NULL`).run();
  } catch {
    // Non-fatal if bucket prefix empty
  }

  lastPruneAt = now;

  return {
    expiredSessions: sessionsRes.meta.changes ?? 0,
    orphanedRows:
      (orphanFavRes.meta.changes ?? 0) +
      (orphanPtRes.meta.changes ?? 0) +
      (orphanEvtRes.meta.changes ?? 0),
    prunedEvents: oldEvtRes.meta.changes ?? 0,
    staleUsers: staleUsersRes.meta.changes ?? 0,
    removedUnusedCovers,
  };
}

export async function maybePruneDatabase(env: Env): Promise<void> {
  const now = Date.now();
  if (now - lastPruneAt < 1000 * 60 * 60) return;
  lastPruneAt = now;
  try {
    await pruneDatabase(env);
  } catch {
    // Ignore background prune errors
  }
}
