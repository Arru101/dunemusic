import { Hono } from 'hono';
import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import type { Env } from './env';
import { hashPasscode, randomToken, sha256Hex, verifyPasscode } from './crypto';
import { ensureSchemaAndSeed, maybePruneDatabase, pruneDatabase } from './seed';
import { parseAudioDuration } from './duration';
import {
  computeSmartQueue,
  computeTrendingFeed,
  type PlayEventRow,
} from './algorithms';
import { createSseResponse, getRealtimeVersion, publishRealtimeEvent } from './realtime';
import type {
  AlgorithmConfig,
  AppSettings,
  DashboardAnalytics,
  FeedbackCategory,
  FeedbackDTO,
  FeedbackStatus,
  LockPublicState,
  LockScope,
  PlaylistDTO,
  TrackDTO,
  TrackStatus,
} from '../shared/types';

type CachedAudioMeta = {
  audio_key: string;
  audio_mime: string;
  audio_size: number;
  cachedAt: number;
};

const audioMetaCache = new Map<string, CachedAudioMeta>();
const AUDIO_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const AUDIO_CACHE_MAX = 500;

// R2 free tier limits (monthly)
const R2_FREE_CLASS_A = 1_000_000;
const R2_FREE_CLASS_B = 10_000_000;
const R2_WARN_RATIO = 0.70;
const R2_CRIT_RATIO = 0.90;

// In-memory op accumulator — batches D1 writes instead of one per stream chunk
let opAccClassA = 0;
let opAccClassB = 0;
let opAccLastFlush = 0;
const OP_FLUSH_INTERVAL_MS = 30_000;
const OP_FLUSH_BATCH_SIZE = 10;

function r2Month(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

interface CtxLike {
  waitUntil?: (promise: Promise<unknown>) => void;
}

async function flushR2Ops(env: Env, ctx: CtxLike | undefined): Promise<void> {
  if (opAccClassA === 0 && opAccClassB === 0) return;
  // Snapshot and reset atomically before the async D1 write
  const a = opAccClassA;
  const b = opAccClassB;
  opAccClassA = 0;
  opAccClassB = 0;
  opAccLastFlush = Date.now();
  const month = r2Month();
  const work = env.DB.prepare(
    `INSERT INTO r2_op_counters (month, class_a, class_b, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(month) DO UPDATE SET
       class_a = class_a + excluded.class_a,
       class_b = class_b + excluded.class_b,
       updated_at = excluded.updated_at`
  )
    .bind(month, a, b, Date.now())
    .run()
    .catch(() => {
      // Restore deltas on transient D1 failure so no op counts are silently lost
      opAccClassA += a;
      opAccClassB += b;
    });
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(work);
  } else {
    await work;
  }
}

function incrementR2Ops(
  env: Env,
  ctx: CtxLike | undefined,
  classA = 0,
  classB = 0
): void {
  opAccClassA += classA;
  opAccClassB += classB;
  const total = opAccClassA + opAccClassB;
  const elapsed = Date.now() - opAccLastFlush;
  if (total >= OP_FLUSH_BATCH_SIZE || elapsed >= OP_FLUSH_INTERVAL_MS) {
    flushR2Ops(env, ctx);
  }
}

// Background repair of tracks stored without a duration: parse the audio bytes
// in R2 and persist the measured duration + bitrate. Processes a bounded batch
// per bootstrap call until none remain.
const HEAL_BATCH = 5;
let lastDurationHealAt = 0;

// Monotonic sync marker: bumped on every user-visible mutation whose natural
// timestamps might not move the max (deletes, hidden toggles, playlist edits),
// so /api/sync/version always advances and remote clients converge fast.
async function bumpSync(env: Env, ctx: CtxLike | undefined): Promise<void> {
  const now = Date.now();
  const work = env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO app_settings (id, uploads_enabled, app_name, updated_at) VALUES ('sync', 1, 'Dune', ?)`
    ).bind(now),
    env.DB.prepare(`UPDATE app_settings SET updated_at = ? WHERE id = 'sync'`).bind(now),
  ]);
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(work);
  else await work.catch(() => undefined);
}

async function healDurations(env: Env): Promise<void> {
  const now = Date.now();
  if (now - lastDurationHealAt < 5 * 60 * 1000) return;
  lastDurationHealAt = now;

  const rows = await env.DB.prepare(
    `SELECT id, audio_key, audio_size FROM tracks
     WHERE (duration_sec IS NULL OR duration_sec <= 0)
       AND (audio_key LIKE '%.mp3' OR audio_key LIKE '%.wav' OR audio_key LIKE '%.m4a'
            OR audio_key LIKE '%.mp4' OR audio_key LIKE '%.aac')
     LIMIT ?`
  )
    .bind(HEAL_BATCH)
    .all<{ id: string; audio_key: string; audio_size: number }>();

  for (const row of rows.results) {
    try {
      // Read only the first 256 KB header slice instead of the entire multi-MB audio file
      const probeLen = Math.min(262144, row.audio_size || 262144);
      const obj = await env.MEDIA_BUCKET.get(row.audio_key, {
        range: { offset: 0, length: probeLen },
      });
      if (!obj) continue;
      const bytes = new Uint8Array(await obj.arrayBuffer());
      const ext = row.audio_key.split('.').pop()?.toLowerCase() ?? '';
      const parsed = parseAudioDuration(bytes, ext, row.audio_size || bytes.byteLength);
      if (parsed && parsed > 1) {
        const bitrate = Math.min(1411, Math.max(64, Math.round(((row.audio_size || bytes.byteLength) * 8) / (parsed * 1000))));
        await env.DB.prepare(
          `UPDATE tracks SET duration_sec = ?, bitrate_kbps = ?, updated_at = ? WHERE id = ?`
        ).bind(parsed, bitrate, now, row.id).run();
      }
    } catch {
      // skip this row; next pass retries remaining ones
    }
  }
}

async function getR2Ops(env: Env): Promise<{ classA: number; classB: number; month: string }> {
  const month = r2Month();
  const row = await env.DB.prepare(
    `SELECT class_a, class_b FROM r2_op_counters WHERE month = ?`
  ).bind(month).first<{ class_a: number; class_b: number }>();
  return {
    classA: (row?.class_a ?? 0) + opAccClassA,
    classB: (row?.class_b ?? 0) + opAccClassB,
    month,
  };
}

interface FeedbackRow {
  id: string;
  user_id: string;
  user_name: string;
  category: string;
  rating: number;
  message: string;
  context: string;
  status: string;
  created_at: number;
}

function mapFeedback(row: FeedbackRow): FeedbackDTO {
  const cat = (['bug', 'feature', 'ui', 'audio', 'other'].includes(row.category)
    ? row.category
    : 'other') as FeedbackCategory;
  const st = (['new', 'reviewed', 'resolved'].includes(row.status) ? row.status : 'new') as FeedbackStatus;
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.user_name,
    category: cat,
    rating: row.rating,
    message: row.message,
    context: row.context,
    status: st,
    createdAt: row.created_at,
  };
}

type AppVariables = {
  userId: string;
  userName: string;
};

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

interface TrackRow {
  id: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  mood: string;
  tags_json: string;
  duration_sec: number;
  bpm: number | null;
  audio_key: string;
  audio_mime: string;
  audio_size: number;
  bitrate_kbps: number;
  cover_key: string | null;
  cover_mime: string | null;
  cover_palette: string;
  uploader_id: string;
  status: TrackStatus;
  is_seed: number;
  play_count: number;
  complete_count: number;
  skip_count: number;
  favorite_count: number;
  created_at: number;
  updated_at: number;
}

interface LockStateRow {
  scope: LockScope;
  enabled: number;
  passcode_hash: string;
  salt: string;
  is_default_passcode: number;
  failed_attempts: number;
  max_attempts: number;
  cooldown_seconds: number;
  locked_until: number;
  auto_lock_minutes: number;
  pause_on_lock: number;
  updated_at: number;
}

interface AlgoRow {
  velocity_weight: number;
  completion_weight: number;
  favorite_weight: number;
  freshness_weight: number;
  similarity_genre_weight: number;
  similarity_mood_weight: number;
  similarity_artist_weight: number;
  similarity_bpm_weight: number;
}

function mapTrack(row: TrackRow, favoriteIds: Set<string>): TrackDTO {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.tags_json);
    if (Array.isArray(parsed)) tags = parsed.map(String);
  } catch {
    tags = [];
  }
  return {
    id: row.id,
    title: row.title,
    artist: row.artist,
    album: row.album,
    genre: row.genre,
    mood: row.mood,
    tags,
    durationSec: row.duration_sec,
    bpm: row.bpm,
    audioUrl: `/api/media/audio/${encodeURIComponent(row.id)}`,
    audioMime: row.audio_mime,
    audioSize: row.audio_size,
    bitrateKbps: row.bitrate_kbps,
    coverUrl: row.cover_key ? `/api/media/cover/${encodeURIComponent(row.id)}` : null,
    coverPalette: row.cover_palette,
    uploaderId: row.uploader_id,
    status: row.status,
    isSeed: row.is_seed === 1,
    playCount: row.play_count,
    completeCount: row.complete_count,
    skipCount: row.skip_count,
    favoriteCount: row.favorite_count,
    isFavorited: favoriteIds.has(row.id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapAlgorithm(row: AlgoRow | null): AlgorithmConfig {
  if (!row) {
    return {
      velocityWeight: 0.42,
      completionWeight: 0.28,
      favoriteWeight: 0.2,
      freshnessWeight: 0.3,
      similarityGenreWeight: 0.35,
      similarityMoodWeight: 0.3,
      similarityArtistWeight: 0.2,
      similarityBpmWeight: 0.15,
    };
  }
  return {
    velocityWeight: row.velocity_weight,
    completionWeight: row.completion_weight,
    favoriteWeight: row.favorite_weight,
    freshnessWeight: row.freshness_weight,
    similarityGenreWeight: row.similarity_genre_weight,
    similarityMoodWeight: row.similarity_mood_weight,
    similarityArtistWeight: row.similarity_artist_weight,
    similarityBpmWeight: row.similarity_bpm_weight,
  };
}

const CONFIG_CACHE_TTL_MS = 30_000;
let cachedAlgo: { value: AlgorithmConfig; cachedAt: number } | null = null;
let cachedAppSettings: { value: AppSettings; cachedAt: number } | null = null;

async function getAlgorithmConfig(env: Env): Promise<AlgorithmConfig> {
  const now = Date.now();
  if (cachedAlgo && now - cachedAlgo.cachedAt < CONFIG_CACHE_TTL_MS) {
    return cachedAlgo.value;
  }
  const row = await env.DB.prepare(`SELECT * FROM algorithm_settings WHERE id = 'default'`).first<AlgoRow>();
  const value = mapAlgorithm(row);
  cachedAlgo = { value, cachedAt: now };
  return value;
}

async function getAppSettings(env: Env): Promise<AppSettings> {
  const now = Date.now();
  if (cachedAppSettings && now - cachedAppSettings.cachedAt < CONFIG_CACHE_TTL_MS) {
    return cachedAppSettings.value;
  }
  const row = await env.DB.prepare(
    `SELECT uploads_enabled, app_name FROM app_settings WHERE id = 'default'`
  ).first<{ uploads_enabled: number; app_name: string }>();
  const value = {
    uploadsEnabled: row ? row.uploads_enabled === 1 : true,
    appName: row?.app_name || 'Dune',
  };
  cachedAppSettings = { value, cachedAt: now };
  return value;
}

function getScopeToken(c: Context<{ Bindings: Env; Variables: AppVariables }>, scope: LockScope): string | undefined {
  const headerName = scope === 'global' ? 'X-Global-Lock-Token' : 'X-Dashboard-Lock-Token';
  const cookieName = scope === 'global' ? 'dune_global_token' : 'dune_dash_token';
  return c.req.header(headerName) || getCookie(c, cookieName);
}

async function resolveLockPublicState(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  scope: LockScope
): Promise<LockPublicState> {
  const row = await c.env.DB.prepare(`SELECT * FROM lock_states WHERE scope = ?`)
    .bind(scope)
    .first<LockStateRow>();

  if (!row) {
    return {
      scope,
      enabled: false,
      unlocked: true,
      isDefaultPasscode: true,
      failedAttempts: 0,
      maxAttempts: 5,
      cooldownSeconds: 60,
      lockedUntil: 0,
      autoLockMinutes: 0,
      pauseOnLock: true,
    };
  }

  const now = Date.now();
  const userId = c.get('userId');
  let unlocked = row.enabled === 0;
  if (row.enabled === 1) {
    const token = getScopeToken(c, scope);
    if (token) {
      const tokenHash = await sha256Hex(token);
      const sess = await c.env.DB.prepare(
        `SELECT token_hash FROM lock_sessions WHERE token_hash = ? AND scope = ? AND user_id = ? AND expires_at > ?`
      )
        .bind(tokenHash, scope, userId, now)
        .first<{ token_hash: string }>();
      if (sess) unlocked = true;
    }
  }

  return {
    scope,
    enabled: row.enabled === 1,
    unlocked,
    isDefaultPasscode: row.is_default_passcode === 1,
    failedAttempts: row.failed_attempts,
    maxAttempts: row.max_attempts,
    cooldownSeconds: row.cooldown_seconds,
    lockedUntil: row.locked_until > now ? row.locked_until : 0,
    autoLockMinutes: row.auto_lock_minutes,
    pauseOnLock: row.pause_on_lock === 1,
  };
}

// Middleware: security headers + initialize DB + resolve/create user session
app.use('/api/*', async (c, next) => {
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  await ensureSchemaAndSeed(c.env);

  const path = c.req.path;
  if (
    path.startsWith('/api/media/') ||
    path === '/api/events/stream' ||
    path === '/api/sync/version' ||
    path === '/api/health'
  ) {
    await next();
    return;
  }

  let rawToken = c.req.header('X-Dune-User') || getCookie(c, 'dune_uid');
  let userId = '';
  let userName = 'Desert Listener';
  const now = Date.now();

  if (rawToken) {
    const tokenHash = await sha256Hex(rawToken);
    const existing = await c.env.DB.prepare(
      `SELECT id, display_name, last_seen_at FROM users WHERE session_token_hash = ?`
    )
      .bind(tokenHash)
      .first<{ id: string; display_name: string; last_seen_at: number }>();
    if (existing) {
      userId = existing.id;
      userName = existing.display_name;
      // Throttle last_seen_at writes to once/min so hot read paths stay fast
      if (now - existing.last_seen_at >= 60_000) {
        const upd = c.env.DB.prepare(`UPDATE users SET last_seen_at = ? WHERE id = ?`).bind(now, userId).run();
        if (c.executionCtx && typeof c.executionCtx.waitUntil === 'function') {
          c.executionCtx.waitUntil(upd);
        } else {
          await upd;
        }
      }
    }
  }

  if (!userId) {
    rawToken = randomToken(24);
    const tokenHash = await sha256Hex(rawToken);
    userId = `usr_${randomToken(8)}`;
    await c.env.DB.prepare(
      `INSERT INTO users (id, session_token_hash, display_name, role, created_at, last_seen_at) VALUES (?, ?, ?, 'listener', ?, ?)`
    )
      .bind(userId, tokenHash, userName, now, now)
      .run();
    setCookie(c, 'dune_uid', rawToken, {
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
      maxAge: 60 * 60 * 24 * 365,
    });
  }

  c.set('userId', userId);
  c.set('userName', userName);
  await next();
});

app.get('/api/health', (c) => {
  return c.json({
    ok: true,
    service: 'dune-music-worker',
    account: c.env.CLOUDFLARE_ACCOUNT_EMAIL ?? 'redacted',
    version: getRealtimeVersion(),
    timestamp: Date.now(),
  });
});

app.get('/api/events/stream', (c) => {
  return createSseResponse(c.req.raw.signal);
});

app.get('/api/sync/version', async (c) => {
  const row = await c.env.DB.prepare(
    `SELECT
      (SELECT COUNT(*) FROM tracks) as cnt,
      MAX(
        COALESCE((SELECT MAX(updated_at) FROM tracks), 0),
        COALESCE((SELECT MAX(updated_at) FROM lock_states), 0),
        COALESCE((SELECT MAX(updated_at) FROM app_settings), 0),
        COALESCE((SELECT MAX(created_at) FROM feedback), 0),
        COALESCE((SELECT MAX(updated_at) FROM playlists), 0),
        COALESCE((SELECT MAX(updated_at) FROM algorithm_settings), 0)
      ) as last_updated`
  ).first<{ cnt: number; last_updated: number }>();

  return c.json({
    version: getRealtimeVersion(),
    trackCount: row?.cnt ?? 0,
    lastUpdated: row?.last_updated ?? 0,
  });
});

// Bootstrap payload
app.get('/api/bootstrap', async (c) => {
  const userId = c.get('userId');
  const userName = c.get('userName');
  const [globalLock, dashboardLock, algorithm, appSettings, r2Ops] = await Promise.all([
    resolveLockPublicState(c, 'global'),
    resolveLockPublicState(c, 'dashboard'),
    getAlgorithmConfig(c.env),
    getAppSettings(c.env),
    getR2Ops(c.env),
  ]);

  if (globalLock.enabled && !globalLock.unlocked) {
    return c.json({
      user: { id: userId, displayName: userName },
      tracks: [],
      trending: [],
      favorites: [],
      playlists: [],
      locks: { global: globalLock, dashboard: dashboardLock },
      algorithm,
      appSettings,
      genres: [],
      r2Ops,
    });
  }

  const [tracksRes, favsRes, playlistsRes, playlistTracksRes, recentEventsRes] =
    await Promise.all([
      c.env.DB.prepare(
        `SELECT id, title, artist, album, genre, mood, tags_json, duration_sec, bpm,
                audio_key, audio_mime, audio_size, bitrate_kbps,
                cover_key, cover_mime, cover_palette, uploader_id, status, is_seed,
                play_count, complete_count, skip_count, favorite_count, created_at, updated_at
         FROM tracks WHERE status = 'published' ORDER BY created_at DESC`
      ).all<TrackRow>(),
      c.env.DB.prepare(`SELECT track_id FROM favorites WHERE user_id = ?`).bind(userId).all<{ track_id: string }>(),
      c.env.DB.prepare(`SELECT * FROM playlists WHERE user_id = ? ORDER BY updated_at DESC`)
        .bind(userId)
        .all<{ id: string; name: string; description: string; created_at: number; updated_at: number }>(),
      c.env.DB.prepare(
        `SELECT pt.playlist_id, pt.track_id FROM playlist_tracks pt
         JOIN playlists p ON p.id = pt.playlist_id
         WHERE p.user_id = ? ORDER BY pt.position ASC`
      )
        .bind(userId)
        .all<{ playlist_id: string; track_id: string }>(),
      c.env.DB.prepare(
        `SELECT track_id, user_id, event_type, completion_ratio, created_at FROM play_events
         WHERE created_at > ? ORDER BY created_at DESC LIMIT 500`
      )
        .bind(Date.now() - 1000 * 60 * 60 * 24 * 7)
        .all<PlayEventRow>(),
    ]);

  if (c.executionCtx && typeof c.executionCtx.waitUntil === 'function') {
    c.executionCtx.waitUntil(Promise.allSettled([maybePruneDatabase(c.env), healDurations(c.env)]));
  }

  const favoriteIds = new Set(favsRes.results.map((f) => f.track_id));
  const tracks = tracksRes.results.map((r) => mapTrack(r, favoriteIds));
  const trending = computeTrendingFeed(tracks, recentEventsRes.results, algorithm);

  const ptMap = new Map<string, string[]>();
  for (const row of playlistTracksRes.results) {
    const arr = ptMap.get(row.playlist_id) ?? [];
    arr.push(row.track_id);
    ptMap.set(row.playlist_id, arr);
  }

  const playlists: PlaylistDTO[] = playlistsRes.results.map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    trackIds: ptMap.get(p.id) ?? [],
    createdAt: p.created_at,
    updatedAt: p.updated_at,
  }));

  const genres = Array.from(new Set(tracks.map((t) => t.genre))).sort();

  return c.json({
    user: { id: userId, displayName: userName },
    tracks,
    trending,
    favorites: Array.from(favoriteIds),
    playlists,
    locks: { global: globalLock, dashboard: dashboardLock },
    algorithm,
    appSettings,
    genres,
    r2Ops,
  });
});

// Track search & filter
app.get('/api/tracks', async (c) => {
  const globalLock = await resolveLockPublicState(c, 'global');
  if (globalLock.enabled && !globalLock.unlocked) {
    return c.json({ error: 'Application is locked', code: 'GLOBAL_LOCKED' }, 423);
  }

  const userId = c.get('userId');
  const q = (c.req.query('q') ?? '').trim().toLowerCase();
  const genre = (c.req.query('genre') ?? '').trim();
  const dateFilter = (c.req.query('dateFilter') ?? 'all').trim();
  const sort = (c.req.query('sort') ?? 'recent').trim();

  const clauses: string[] = [`status = 'published'`];
  const binds: unknown[] = [];

  if (genre && genre !== 'All') {
    const gLower = genre.toLowerCase();
    clauses.push(`(LOWER(genre) = ? OR LOWER(mood) = ? OR LOWER(tags_json) LIKE ?)`);
    binds.push(gLower, gLower, `%${gLower}%`);
  }

  const now = Date.now();
  if (dateFilter === 'today') {
    clauses.push(`created_at >= ?`);
    binds.push(now - 1000 * 60 * 60 * 24);
  } else if (dateFilter === 'week') {
    clauses.push(`created_at >= ?`);
    binds.push(now - 1000 * 60 * 60 * 24 * 7);
  } else if (dateFilter === 'month') {
    clauses.push(`created_at >= ?`);
    binds.push(now - 1000 * 60 * 60 * 24 * 30);
  }

  if (q) {
    clauses.push(
      `(LOWER(title) LIKE ? OR LOWER(artist) LIKE ? OR LOWER(album) LIKE ? OR LOWER(genre) LIKE ? OR LOWER(mood) LIKE ? OR LOWER(tags_json) LIKE ?)`
    );
    const pattern = `%${q}%`;
    binds.push(pattern, pattern, pattern, pattern, pattern, pattern);
  }

  const orderBy =
    sort === 'popular'
      ? 'play_count DESC, favorite_count DESC'
      : sort === 'title'
        ? 'title ASC'
        : 'created_at DESC';

  const sql = `SELECT * FROM tracks WHERE ${clauses.join(' AND ')} ORDER BY ${orderBy}`;
  const [tracksRes, favsRes] = await Promise.all([
    c.env.DB.prepare(sql).bind(...binds).all<TrackRow>(),
    c.env.DB.prepare(`SELECT track_id FROM favorites WHERE user_id = ?`).bind(userId).all<{ track_id: string }>(),
  ]);

  const favoriteIds = new Set(favsRes.results.map((f) => f.track_id));
  let tracks = tracksRes.results.map((r) => mapTrack(r, favoriteIds));

  if (sort === 'trending') {
    const [algo, recentEvents] = await Promise.all([
      getAlgorithmConfig(c.env),
      c.env.DB.prepare(
        `SELECT track_id, user_id, event_type, completion_ratio, created_at FROM play_events
         WHERE created_at > ? ORDER BY created_at DESC LIMIT 500`
      )
        .bind(now - 1000 * 60 * 60 * 24 * 7)
        .all<PlayEventRow>(),
    ]);
    tracks = computeTrendingFeed(tracks, recentEvents.results, algo, now);
  }

  return c.json({ tracks });
});

// Mobile & Web Audio Upload
const ALLOWED_AUDIO_EXTENSIONS = new Set(['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'webm', 'flac']);

function inferAudioMime(ext: string, fallbackMime: string): string {
  switch (ext) {
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
    case 'aac':
      return 'audio/mp4';
    case 'wav':
      return 'audio/wav';
    case 'ogg':
    case 'oga':
      return 'audio/ogg';
    case 'webm':
      return 'audio/webm';
    case 'flac':
      return 'audio/flac';
    default:
      return fallbackMime || 'audio/mpeg';
  }
}

app.post('/api/tracks/upload', async (c) => {
  const [globalLock, dashLock, appSettings] = await Promise.all([
    resolveLockPublicState(c, 'global'),
    resolveLockPublicState(c, 'dashboard'),
    getAppSettings(c.env),
  ]);
  if (globalLock.enabled && !globalLock.unlocked) {
    return c.json({ error: 'Application is locked', code: 'GLOBAL_LOCKED' }, 423);
  }
  if (!appSettings.uploadsEnabled && !(dashLock.unlocked && dashLock.enabled)) {
    return c.json({ error: 'Listener uploads are currently paused by admin.', code: 'UPLOADS_PAUSED' }, 403);
  }

  const userId = c.get('userId');
  const maxBytes = Number(c.env.MAX_UPLOAD_BYTES ?? 52_428_800);

  const form = await c.req.formData();
  const audioEntry = form.get('audio');
  if (!audioEntry || typeof audioEntry === 'string') {
    return c.json({ error: 'Audio file is required.' }, 400);
  }
  const audioFile = audioEntry as File;

  const legalConfirmed = form.get('legalConfirmed');
  if (legalConfirmed !== 'true') {
    return c.json({ error: 'Please confirm original or authorized audio rights before uploading.' }, 400);
  }

  const filename = audioFile.name || 'track.mp3';
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  const isAudioMime = audioFile.type.startsWith('audio/') || audioFile.type === 'video/webm';
  if (!ALLOWED_AUDIO_EXTENSIONS.has(ext) && !isAudioMime) {
    return c.json(
      { error: 'Unsupported audio format. Please upload MP3, AAC/M4A, WAV, OGG, or WebM.' },
      400
    );
  }

  if (audioFile.size <= 0 || audioFile.size > maxBytes) {
    return c.json(
      { error: `Audio file must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))} MB.` },
      400
    );
  }

  const titleRaw = String(form.get('title') ?? '').trim();
  const cleanedBaseName = filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const title = titleRaw || cleanedBaseName || 'Untitled Desert Track';
  const artist = String(form.get('artist') ?? '').trim() || 'Independent Nomad';
  const album = String(form.get('album') ?? '').trim() || 'Single';
  const genre = String(form.get('genre') ?? '').trim() || 'Ambient';
  const mood = String(form.get('mood') ?? '').trim() || 'Warm';
  const tagsRaw = String(form.get('tags') ?? '').trim();
  const tags = tagsRaw
    ? tagsRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 10)
    : [genre.toLowerCase(), mood.toLowerCase()];

  let durationSec = Math.max(0, Number(form.get('durationSec') ?? 0) || 0);

  const trackId = `trk_${randomToken(8)}`;
  const audioExt = ALLOWED_AUDIO_EXTENSIONS.has(ext) ? ext : 'mp3';
  const audioMime = inferAudioMime(audioExt, audioFile.type);
  const audioKey = `tracks/${trackId}.${audioExt}`;

  // Server-side duration parsing when the client could not measure it,
  // so no track is ever catalogued with 0:00.
  if (!(durationSec > 0)) {
    try {
      const SLICE = 1024 * 1024;
      const head = new Uint8Array(
        await audioFile.slice(0, Math.min(audioFile.size, SLICE)).arrayBuffer()
      );
      let parsed = parseAudioDuration(head, audioExt, audioFile.size);
      if (!parsed && (audioExt === 'm4a' || audioExt === 'mp4' || audioExt === 'aac')) {
        const tail = new Uint8Array(
          await audioFile.slice(Math.max(0, audioFile.size - SLICE)).arrayBuffer()
        );
        parsed = parseAudioDuration(tail, audioExt, audioFile.size);
      }
      if (parsed && parsed > 0) durationSec = parsed;
    } catch {
      // fall back to playback-time backfill
    }
  }

  const bpmRaw = Number(form.get('bpm') ?? 0);
  const bpm = bpmRaw >= 40 && bpmRaw <= 240 ? Math.round(bpmRaw) : null;

  const palettes = ['#D48A4E', '#B85D28', '#9F4D20', '#C68652'];
  const palette = palettes[Math.floor(Math.random() * palettes.length)];
  const coverKey: string | null = null;
  const coverMime: string | null = null;

  const bitrateKbps =
    durationSec > 1 ? Math.min(1411, Math.max(64, Math.round((audioFile.size * 8) / (durationSec * 1000)))) : 192;
  const now = Date.now();

  try {
    await c.env.MEDIA_BUCKET.put(audioKey, audioFile.stream(), {
      httpMetadata: {
        contentType: audioMime,
        cacheControl: 'public, max-age=31536000, immutable',
      },
    });
  } catch (err) {
    return c.json({ error: `Storage upload failed: ${(err as Error).message}` }, 500);
  }

  try {
    await c.env.DB.prepare(
      `INSERT INTO tracks (
        id, title, artist, album, genre, mood, tags_json, duration_sec, bpm,
        audio_key, audio_mime, audio_size, bitrate_kbps,
        cover_key, cover_mime, cover_palette, uploader_id, status, is_seed,
        play_count, complete_count, skip_count, favorite_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 0, 0, 0, 0, 0, ?, ?)`
    )
      .bind(
        trackId,
        title,
        artist,
        album,
        genre,
        mood,
        JSON.stringify(tags),
        durationSec,
        bpm,
        audioKey,
        audioMime,
        audioFile.size,
        bitrateKbps,
        coverKey,
        coverMime,
        palette,
        userId,
        now,
        now
      )
      .run();
  } catch (err) {
    await c.env.MEDIA_BUCKET.delete(audioKey).catch(() => undefined);
    return c.json({ error: `Catalog save failed: ${(err as Error).message}` }, 500);
  }

  const createdRow = await c.env.DB.prepare(`SELECT * FROM tracks WHERE id = ?`).bind(trackId).first<TrackRow>();
  if (!createdRow) {
    return c.json({ error: 'Failed to load uploaded track.' }, 500);
  }

  publishRealtimeEvent('track:created', { trackId });
  incrementR2Ops(c.env, c.executionCtx, 1, 0);
  bumpSync(c.env, c.executionCtx);
  return c.json({ track: mapTrack(createdRow, new Set()) }, 201);
});

// High-speed HTTP Byte-Range Audio Streaming (206 Partial Content)
app.on(['GET', 'HEAD'], '/api/media/audio/:id', async (c) => {
  const id = c.req.param('id');
  const now = Date.now();
  const cached = audioMetaCache.get(id);
  let track: { audio_key: string; audio_mime: string; audio_size: number } | null = null;
  if (cached && now - cached.cachedAt < AUDIO_CACHE_TTL_MS) {
    track = cached;
  } else {
    track = await c.env.DB.prepare(`SELECT audio_key, audio_mime, audio_size FROM tracks WHERE id = ? AND status = 'published'`)
      .bind(id)
      .first<{ audio_key: string; audio_mime: string; audio_size: number }>();
    if (track) {
      if (audioMetaCache.size > AUDIO_CACHE_MAX) audioMetaCache.clear();
      audioMetaCache.set(id, { ...track, cachedAt: now });
    }
  }

  if (!track) return c.json({ error: 'Track not found' }, 404);

  const rangeHeader = c.req.header('Range');
  const totalSize = track.audio_size;
  const etag = `"${id}-${totalSize}"`;

  const baseHeaders: Record<string, string> = {
    'Content-Type': track.audio_mime || 'audio/mpeg',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Timing-Allow-Origin': '*',
    ETag: etag,
  };

  if (c.req.query('download') === '1') {
    const rawName = (c.req.query('name') || track.audio_key.split('/').pop() || `${id}.mp3`)
      .replace(/["\\\r\n]/g, '')
      .trim();
    baseHeaders['Content-Disposition'] = `attachment; filename="${rawName || 'dune-track.mp3'}"`;
  }

  if (!rangeHeader && c.req.header('If-None-Match') === etag) {
    return new Response(null, { status: 304, headers: {
      ...baseHeaders,
      'Cache-Control': 'public, max-age=31536000, immutable',
    }});
  }

  if (c.req.method === 'HEAD') {
    return new Response(null, {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Length': String(totalSize),
      },
    });
  }

  const edgeCache = (caches as unknown as { default?: Cache }).default;
  const originUrl = new URL(c.req.url);
  const canonicalUrl = `${originUrl.origin}/api/media/audio/${encodeURIComponent(id)}?v=${totalSize}`;

  if (rangeHeader && rangeHeader.startsWith('bytes=')) {
    const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
    if (match) {
      const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB — 4× fewer Class B ops per song, same latency
      let start = match[1] ? parseInt(match[1], 10) : 0;
      let end = match[2] ? parseInt(match[2], 10) : Math.min(totalSize - 1, start + CHUNK_SIZE - 1);

      if (!match[1] && match[2]) {
        const suffixLength = parseInt(match[2], 10);
        start = Math.max(0, totalSize - suffixLength);
        end = totalSize - 1;
      }

      if (Number.isNaN(start) || Number.isNaN(end) || start >= totalSize || end < start) {
        return new Response(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${totalSize}` },
        });
      }

      end = Math.min(end, totalSize - 1);

      // If the remaining bytes after this chunk are < 512 KB, extend to EOF — saves 1 op per song
      const remaining = totalSize - end - 1;
      if (remaining > 0 && remaining < 512 * 1024) {
        end = totalSize - 1;
      }

      const length = end - start + 1;
      const chunkCacheKey = new Request(`${canonicalUrl}&r=${start}-${end}`, { method: 'GET' });

      // Serve repeat range chunks straight from Cloudflare Edge Cache (0 R2 ops!)
      if (edgeCache) {
        const cached = await edgeCache.match(chunkCacheKey).catch(() => undefined);
        if (cached) {
          return new Response(cached.body, {
            status: 206,
            headers: {
              ...baseHeaders,
              'Content-Range': `bytes ${start}-${end}/${totalSize}`,
              'Content-Length': String(length),
              'X-Dune-Cache': 'HIT',
            },
          });
        }
      }

      const obj = await c.env.MEDIA_BUCKET.get(track.audio_key, {
        range: { offset: start, length },
      });
      if (!obj) return c.json({ error: 'Audio object missing in R2' }, 404);

      incrementR2Ops(c.env, c.executionCtx, 0, 1);

      // Stream directly (zero 5 MB Worker RAM buffer) & tee into Edge Cache for repeat plays
      // Skip tiny probe requests (< 64 KB, e.g. iOS Safari bytes=0-1) so they don't pollute cache
      if (edgeCache && obj.body && length >= 65536 && length <= 5 * 1024 * 1024) {
        const [clientBody, cacheBody] = obj.body.tee();
        const cacheResp = new Response(cacheBody, {
          status: 200,
          headers: {
            'Content-Type': baseHeaders['Content-Type'],
            'Cache-Control': 'public, max-age=31536000, immutable',
            'Content-Length': String(length),
          },
        });
        c.executionCtx.waitUntil(edgeCache.put(chunkCacheKey, cacheResp).catch(() => undefined));
        return new Response(clientBody, {
          status: 206,
          headers: {
            ...baseHeaders,
            'Content-Range': `bytes ${start}-${end}/${totalSize}`,
            'Content-Length': String(length),
            'X-Dune-Cache': 'MISS',
          },
        });
      }

      return new Response(obj.body, {
        status: 206,
        headers: {
          ...baseHeaders,
          'Content-Range': `bytes ${start}-${end}/${totalSize}`,
          'Content-Length': String(length),
          'X-Dune-Cache': 'BYPASS',
        },
      });
    }
  }

  const fullCacheKey = new Request(canonicalUrl, { method: 'GET' });
  if (edgeCache) {
    const cached = await edgeCache.match(fullCacheKey).catch(() => undefined);
    if (cached) {
      return new Response(cached.body, {
        status: 200,
        headers: {
          ...baseHeaders,
          'Content-Length': String(totalSize),
          'X-Dune-Cache': 'HIT',
        },
      });
    }
  }

  const obj = await c.env.MEDIA_BUCKET.get(track.audio_key);
  if (!obj) return c.json({ error: 'Audio object missing in R2' }, 404);

  incrementR2Ops(c.env, c.executionCtx, 0, 1);

  if (edgeCache && obj.body && obj.size <= 15 * 1024 * 1024) {
    const [clientBody, cacheBody] = obj.body.tee();
    const cacheResp = new Response(cacheBody, {
      status: 200,
      headers: {
        'Content-Type': baseHeaders['Content-Type'],
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Content-Length': String(obj.size),
      },
    });
    c.executionCtx.waitUntil(edgeCache.put(fullCacheKey, cacheResp).catch(() => undefined));
    return new Response(clientBody, {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Length': String(obj.size),
        'X-Dune-Cache': 'MISS',
      },
    });
  }

  return new Response(obj.body, {
    status: 200,
    headers: {
      ...baseHeaders,
      'Content-Length': String(obj.size),
      'X-Dune-Cache': 'BYPASS',
    },
  });
});

// Toggle Favorite
app.post('/api/favorites/:trackId', async (c) => {
  const globalLock = await resolveLockPublicState(c, 'global');
  if (globalLock.enabled && !globalLock.unlocked) {
    return c.json({ error: 'Application is locked', code: 'GLOBAL_LOCKED' }, 423);
  }

  const userId = c.get('userId');
  const trackId = c.req.param('trackId');

  const track = await c.env.DB.prepare(`SELECT id, favorite_count FROM tracks WHERE id = ?`)
    .bind(trackId)
    .first<{ id: string; favorite_count: number }>();
  if (!track) return c.json({ error: 'Track not found' }, 404);

  const existing = await c.env.DB.prepare(
    `SELECT track_id FROM favorites WHERE user_id = ? AND track_id = ?`
  )
    .bind(userId, trackId)
    .first<{ track_id: string }>();

  const nowMs = Date.now();
  let isFavorited = false;
  if (existing) {
    await c.env.DB.batch([
      c.env.DB.prepare(`DELETE FROM favorites WHERE user_id = ? AND track_id = ?`).bind(userId, trackId),
      c.env.DB.prepare(
        `UPDATE tracks SET favorite_count = MAX(0, favorite_count - 1), updated_at = ? WHERE id = ?`
      ).bind(nowMs, trackId),
    ]);
    isFavorited = false;
  } else {
    await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO favorites (user_id, track_id, created_at) VALUES (?, ?, ?)`).bind(
        userId,
        trackId,
        nowMs
      ),
      c.env.DB.prepare(
        `UPDATE tracks SET favorite_count = favorite_count + 1, updated_at = ? WHERE id = ?`
      ).bind(nowMs, trackId),
    ]);
    isFavorited = true;
  }
  bumpSync(c.env, c.executionCtx);

  const favoriteCount = Math.max(0, track.favorite_count + (isFavorited ? 1 : -1));
  publishRealtimeEvent('favorite:updated', { trackId, favoriteCount });

  return c.json({
    trackId,
    isFavorited,
    favoriteCount,
  });
});

// Playlists CRUD
app.post('/api/playlists', async (c) => {
  const globalLock = await resolveLockPublicState(c, 'global');
  if (globalLock.enabled && !globalLock.unlocked) {
    return c.json({ error: 'Application is locked', code: 'GLOBAL_LOCKED' }, 423);
  }
  const userId = c.get('userId');
  const body = await c.req.json<{ name?: string; description?: string; trackIds?: string[] }>();
  const name = (body.name ?? '').trim();
  if (!name) return c.json({ error: 'Playlist name is required' }, 400);

  const id = `pl_${randomToken(8)}`;
  const now = Date.now();
  const trackIds = Array.isArray(body.trackIds)
    ? body.trackIds.map((t) => String(t).trim()).filter(Boolean)
    : [];

  const statements = [
    c.env.DB.prepare(
      `INSERT INTO playlists (id, user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(id, userId, name, (body.description ?? '').trim(), now, now),
    ...trackIds.map((tid, i) =>
      c.env.DB.prepare(
        `INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at) VALUES (?, ?, ?, ?)`
      ).bind(id, tid, i, now)
    ),
  ];
  await c.env.DB.batch(statements);

  publishRealtimeEvent('playlist:updated', { playlistId: id });
  bumpSync(c.env, c.executionCtx);
  return c.json(
    {
      playlist: {
        id,
        name,
        description: (body.description ?? '').trim(),
        trackIds,
        createdAt: now,
        updatedAt: now,
      },
    },
    201
  );
});

app.post('/api/playlists/:id/tracks', async (c) => {
  const globalLock = await resolveLockPublicState(c, 'global');
  if (globalLock.enabled && !globalLock.unlocked) {
    return c.json({ error: 'Application is locked', code: 'GLOBAL_LOCKED' }, 423);
  }
  const userId = c.get('userId');
  const playlistId = c.req.param('id');
  const body = await c.req.json<{ trackId: string }>();

  const pl = await c.env.DB.prepare(`SELECT id FROM playlists WHERE id = ? AND user_id = ?`)
    .bind(playlistId, userId)
    .first();
  if (!pl) return c.json({ error: 'Playlist not found' }, 404);

  const posRow = await c.env.DB.prepare(
    `SELECT COALESCE(MAX(position), -1) as max_pos FROM playlist_tracks WHERE playlist_id = ?`
  )
    .bind(playlistId)
    .first<{ max_pos: number }>();

  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at) VALUES (?, ?, ?, ?)`
    ).bind(playlistId, body.trackId, (posRow?.max_pos ?? -1) + 1, now),
    c.env.DB.prepare(`UPDATE playlists SET updated_at = ? WHERE id = ?`).bind(now, playlistId),
  ]);

  publishRealtimeEvent('playlist:updated', { playlistId });
  bumpSync(c.env, c.executionCtx);
  return c.json({ ok: true });
});

app.delete('/api/playlists/:id/tracks/:trackId', async (c) => {
  const globalLock = await resolveLockPublicState(c, 'global');
  if (globalLock.enabled && !globalLock.unlocked) {
    return c.json({ error: 'Application is locked', code: 'GLOBAL_LOCKED' }, 423);
  }
  const userId = c.get('userId');
  const playlistId = c.req.param('id');
  const trackId = c.req.param('trackId');
  const pl = await c.env.DB.prepare(`SELECT id FROM playlists WHERE id = ? AND user_id = ?`)
    .bind(playlistId, userId)
    .first();
  if (!pl) return c.json({ error: 'Playlist not found' }, 404);

  await c.env.DB.prepare(`DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?`)
    .bind(playlistId, trackId)
    .run();
  publishRealtimeEvent('playlist:updated', { playlistId });
  bumpSync(c.env, c.executionCtx);
  return c.json({ ok: true });
});

app.patch('/api/playlists/:id', async (c) => {
  const globalLock = await resolveLockPublicState(c, 'global');
  if (globalLock.enabled && !globalLock.unlocked) {
    return c.json({ error: 'Application is locked', code: 'GLOBAL_LOCKED' }, 423);
  }
  const userId = c.get('userId');
  const playlistId = c.req.param('id');
  const body = await c.req.json<{
    name?: string;
    description?: string;
    trackIds?: string[];
  }>();

  const pl = await c.env.DB.prepare(
    `SELECT id, name, description FROM playlists WHERE id = ? AND user_id = ?`
  )
    .bind(playlistId, userId)
    .first<{ id: string; name: string; description: string }>();
  if (!pl) return c.json({ error: 'Playlist not found' }, 404);

  const nextName =
    body.name !== undefined ? body.name.trim().slice(0, 80) : pl.name;
  if (!nextName) return c.json({ error: 'Playlist name cannot be empty' }, 400);
  const nextDesc =
    body.description !== undefined ? body.description.trim().slice(0, 240) : pl.description;
  const now = Date.now();

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE playlists SET name = ?, description = ?, updated_at = ? WHERE id = ? AND user_id = ?`
    ).bind(nextName, nextDesc, now, playlistId, userId),
  ];

  let nextTrackIds: string[] | undefined;
  if (Array.isArray(body.trackIds)) {
    const cleanIds = Array.from(
      new Set(body.trackIds.map((id) => String(id).trim()).filter(Boolean))
    );
    nextTrackIds = cleanIds;
    stmts.push(
      c.env.DB.prepare(`DELETE FROM playlist_tracks WHERE playlist_id = ?`).bind(playlistId)
    );
    cleanIds.forEach((tid, idx) => {
      stmts.push(
        c.env.DB.prepare(
          `INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at) VALUES (?, ?, ?, ?)`
        ).bind(playlistId, tid, idx, now)
      );
    });
  }

  await c.env.DB.batch(stmts);
  publishRealtimeEvent('playlist:updated', { playlistId });
  bumpSync(c.env, c.executionCtx);

  return c.json({
    ok: true,
    playlist: {
      id: playlistId,
      name: nextName,
      description: nextDesc,
      ...(nextTrackIds ? { trackIds: nextTrackIds } : {}),
    },
  });
});

app.delete('/api/playlists/:id', async (c) => {
  const globalLock = await resolveLockPublicState(c, 'global');
  if (globalLock.enabled && !globalLock.unlocked) {
    return c.json({ error: 'Application is locked', code: 'GLOBAL_LOCKED' }, 423);
  }
  const userId = c.get('userId');
  const playlistId = c.req.param('id');
  const pl = await c.env.DB.prepare(`SELECT id FROM playlists WHERE id = ? AND user_id = ?`)
    .bind(playlistId, userId)
    .first();
  if (!pl) return c.json({ error: 'Playlist not found' }, 404);

  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM playlist_tracks WHERE playlist_id = ?`).bind(playlistId),
    c.env.DB.prepare(`DELETE FROM playlists WHERE id = ? AND user_id = ?`).bind(playlistId, userId),
  ]);
  publishRealtimeEvent('playlist:updated', { playlistId });
  bumpSync(c.env, c.executionCtx);
  return c.json({ ok: true });
});

// Play Telemetry & Completion / Skip Tracking
app.post('/api/events/play', async (c) => {
  const globalLock = await resolveLockPublicState(c, 'global');
  if (globalLock.enabled && !globalLock.unlocked) {
    return c.json({ error: 'Application is locked', code: 'GLOBAL_LOCKED' }, 423);
  }
  const userId = c.get('userId');
  const body = await c.req.json<{
    trackId: string;
    eventType: 'play' | 'progress' | 'complete' | 'skip';
    listenedSec?: number;
    durationSec?: number;
  }>();

  if (!body.trackId || typeof body.trackId !== 'string' || !['play', 'progress', 'complete', 'skip'].includes(body.eventType)) {
    return c.json({ error: 'Invalid play event' }, 400);
  }

  const rawListened = Number(body.listenedSec ?? 0);
  const rawDuration = Number(body.durationSec ?? 0);
  const listenedSec = Number.isFinite(rawListened) ? Math.max(0, rawListened) : 0;
  const durationSec = Number.isFinite(rawDuration) ? Math.max(0, rawDuration) : 0;
  const ratio = durationSec > 0 ? Math.min(1, listenedSec / durationSec) : body.eventType === 'complete' ? 1 : 0;
  const now = Date.now();
  const eventId = `evt_${randomToken(8)}`;

  const statements = [
    c.env.DB.prepare(
      `INSERT INTO play_events (id, user_id, track_id, event_type, listened_sec, duration_sec, completion_ratio, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(eventId, userId, body.trackId, body.eventType, listenedSec, durationSec, ratio, now),
  ];

  if (body.eventType === 'play') {
    statements.push(
      c.env.DB.prepare(`UPDATE tracks SET play_count = play_count + 1 WHERE id = ?`).bind(body.trackId)
    );
  } else if (body.eventType === 'complete') {
    statements.push(
      c.env.DB.prepare(`UPDATE tracks SET complete_count = complete_count + 1 WHERE id = ?`).bind(
        body.trackId
      )
    );
  } else if (body.eventType === 'skip') {
    statements.push(
      c.env.DB.prepare(`UPDATE tracks SET skip_count = skip_count + 1 WHERE id = ?`).bind(body.trackId)
    );
  }

  if (durationSec > 1) {
    statements.push(
      c.env.DB.prepare(
        `UPDATE tracks SET duration_sec = ?, updated_at = ? WHERE id = ? AND (duration_sec IS NULL OR duration_sec <= 0)`
      ).bind(durationSec, now, body.trackId)
    );
  }

  await c.env.DB.batch(statements);
  publishRealtimeEvent('play:updated', { trackId: body.trackId, eventType: body.eventType });
  return c.json({ ok: true });
});

// Smart Queue & Autoplay Endpoint
app.get('/api/queue/smart', async (c) => {
  const globalLock = await resolveLockPublicState(c, 'global');
  if (globalLock.enabled && !globalLock.unlocked) {
    return c.json({ error: 'Application is locked', code: 'GLOBAL_LOCKED' }, 423);
  }
  const userId = c.get('userId');
  const currentTrackId = c.req.query('currentTrackId') ?? '';
  const recentIds = (c.req.query('recentIds') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const skippedIds = (c.req.query('skippedIds') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const mode = c.req.query('mode') === 'shuffle' ? 'shuffle' : 'smart';
  const limit = Math.min(20, Math.max(1, Number(c.req.query('limit') ?? 8)));

  const [tracksRes, favsRes, userEventsRes, algo] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, title, artist, album, genre, mood, tags_json, duration_sec, bpm,
              audio_key, audio_mime, audio_size, bitrate_kbps,
              cover_key, cover_mime, cover_palette, uploader_id, status, is_seed,
              play_count, complete_count, skip_count, favorite_count, created_at, updated_at
       FROM tracks WHERE status = 'published'`
    ).all<TrackRow>(),
    c.env.DB.prepare(`SELECT track_id FROM favorites WHERE user_id = ?`).bind(userId).all<{ track_id: string }>(),
    c.env.DB.prepare(
      `SELECT track_id, user_id, event_type, completion_ratio, created_at FROM play_events
       WHERE user_id = ? ORDER BY created_at DESC LIMIT 150`
    )
      .bind(userId)
      .all<PlayEventRow>(),
    getAlgorithmConfig(c.env),
  ]);

  const favoriteIds = new Set(favsRes.results.map((f) => f.track_id));
  const tracks = tracksRes.results.map((r) => mapTrack(r, favoriteIds));
  const anchor = tracks.find((t) => t.id === currentTrackId) ?? null;

  const items = computeSmartQueue(
    anchor,
    tracks,
    recentIds,
    userEventsRes.results,
    favoriteIds,
    algo,
    limit,
    { skippedIds, mode }
  );

  return c.json({ items });
});

// Security Locks: Unlock / Lock / Configure
app.post('/api/locks/:scope/unlock', async (c) => {
  const scopeParam = c.req.param('scope');
  if (scopeParam !== 'global' && scopeParam !== 'dashboard') {
    return c.json({ error: 'Invalid lock scope' }, 400);
  }
  const scope: LockScope = scopeParam;
  const userId = c.get('userId');
  const body = await c.req.json<{ passcode?: string }>();
  const passcode = String(body.passcode ?? '');

  if (!passcode) {
    return c.json({ error: 'Passcode is required' }, 400);
  }

  const row = await c.env.DB.prepare(`SELECT * FROM lock_states WHERE scope = ?`)
    .bind(scope)
    .first<LockStateRow>();
  if (!row) return c.json({ error: 'Lock state unavailable' }, 500);

  const now = Date.now();
  if (row.locked_until > now) {
    const retryAfterSec = Math.ceil((row.locked_until - now) / 1000);
    return c.json(
      {
        error: `Too many failed attempts. Try again in ${retryAfterSec}s.`,
        retryAfterSec,
        lockedUntil: row.locked_until,
      },
      429
    );
  }

  const valid = await verifyPasscode(passcode, row.salt, row.passcode_hash);
  if (!valid) {
    const nextFailed = row.failed_attempts + 1;
    const hitLimit = nextFailed >= row.max_attempts;
    const lockedUntil = hitLimit ? now + row.cooldown_seconds * 1000 : 0;

    // Atomic increment to prevent concurrent requests racing the counter
    if (hitLimit) {
      await c.env.DB.prepare(
        `UPDATE lock_states SET failed_attempts = 0, locked_until = ?, updated_at = ? WHERE scope = ?`
      ).bind(lockedUntil, now, scope).run();
    } else {
      await c.env.DB.prepare(
        `UPDATE lock_states SET failed_attempts = failed_attempts + 1, updated_at = ? WHERE scope = ? AND failed_attempts < ?`
      ).bind(now, scope, row.max_attempts - 1).run();
    }

    if (hitLimit) {
      return c.json(
        {
          error: `Attempt limit reached. Locked for ${row.cooldown_seconds}s.`,
          retryAfterSec: row.cooldown_seconds,
          lockedUntil,
          remainingAttempts: 0,
        },
        429
      );
    }

    return c.json(
      {
        error: `Incorrect passcode. ${row.max_attempts - nextFailed} attempt(s) left before cooldown.`,
        remainingAttempts: row.max_attempts - nextFailed,
      },
      401
    );
  }

  // Valid passcode: issue session token
  const rawToken = randomToken(24);
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = now + 1000 * 60 * 60 * 12; // 12 hours

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE lock_states SET failed_attempts = 0, locked_until = 0, updated_at = ? WHERE scope = ?`
    ).bind(now, scope),
    c.env.DB.prepare(
      `INSERT INTO lock_sessions (token_hash, scope, user_id, unlocked_at, expires_at) VALUES (?, ?, ?, ?, ?)`
    ).bind(tokenHash, scope, userId, now, expiresAt),
  ]);

  const cookieName = scope === 'global' ? 'dune_global_token' : 'dune_dash_token';
  setCookie(c, cookieName, rawToken, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    maxAge: 60 * 60 * 12,
  });

  const lock = await resolveLockPublicState(c, scope);
  publishRealtimeEvent('lock:updated', { scope, unlocked: true });
  return c.json({ ok: true, lock: { ...lock, unlocked: true } }, 200, {
    'Cache-Control': 'no-store',
  });
});

app.post('/api/locks/:scope/lock', async (c) => {
  const scopeParam = c.req.param('scope');
  if (scopeParam !== 'global' && scopeParam !== 'dashboard') {
    return c.json({ error: 'Invalid lock scope' }, 400);
  }
  const scope: LockScope = scopeParam;

  const token = getScopeToken(c, scope);
  if (token) {
    const tokenHash = await sha256Hex(token);
    await c.env.DB.prepare(`DELETE FROM lock_sessions WHERE token_hash = ?`).bind(tokenHash).run();
  }

  const now = Date.now();
  await c.env.DB.prepare(`UPDATE lock_states SET enabled = 1, updated_at = ? WHERE scope = ?`)
    .bind(now, scope)
    .run();

  const cookieName = scope === 'global' ? 'dune_global_token' : 'dune_dash_token';
  setCookie(c, cookieName, '', { path: '/', maxAge: 0 });

  const lock = await resolveLockPublicState(c, scope);
  publishRealtimeEvent('lock:updated', { scope, unlocked: false });
  return c.json({ ok: true, lock: { ...lock, enabled: true, unlocked: false } }, 200, {
    'Cache-Control': 'no-store',
  });
});

app.put('/api/locks/:scope/config', async (c) => {
  const scopeParam = c.req.param('scope');
  if (scopeParam !== 'global' && scopeParam !== 'dashboard') {
    return c.json({ error: 'Invalid lock scope' }, 400);
  }
  const scope: LockScope = scopeParam;
  const userId = c.get('userId');

  // Both Global Lock and Dashboard Lock configuration require Studio Dashboard to be unlocked
  const dashLock = await resolveLockPublicState(c, 'dashboard');
  if (dashLock.enabled && !dashLock.unlocked) {
    return c.json(
      { error: 'Unlock Studio Dashboard before changing lock configuration.', code: 'DASHBOARD_LOCKED' },
      423
    );
  }

  const body = await c.req.json<{
    enabled?: boolean;
    newPasscode?: string;
    autoLockMinutes?: number;
    pauseOnLock?: boolean;
  }>();

  const existing = await c.env.DB.prepare(`SELECT * FROM lock_states WHERE scope = ?`)
    .bind(scope)
    .first<LockStateRow>();
  if (!existing) return c.json({ error: 'Lock state missing' }, 500);

  let passcodeHash = existing.passcode_hash;
  let salt = existing.salt;
  let isDefault = existing.is_default_passcode;

  if (body.newPasscode !== undefined && body.newPasscode.trim() !== '') {
    const clean = body.newPasscode.trim();
    if (clean.length < 4 || clean.length > 32) {
      return c.json({ error: 'Passcode must be 4 to 32 characters.' }, 400);
    }
    const hashed = await hashPasscode(clean);
    passcodeHash = hashed.hash;
    salt = hashed.salt;
    isDefault = 0;
  }

  const enabled = body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing.enabled;
  const autoLockMinutes =
    body.autoLockMinutes !== undefined
      ? Math.max(0, Math.min(240, Math.round(body.autoLockMinutes)))
      : existing.auto_lock_minutes;
  const pauseOnLock =
    body.pauseOnLock !== undefined ? (body.pauseOnLock ? 1 : 0) : existing.pause_on_lock;
  const now = Date.now();

  await c.env.DB.prepare(
    `UPDATE lock_states SET enabled = ?, passcode_hash = ?, salt = ?, is_default_passcode = ?,
     auto_lock_minutes = ?, pause_on_lock = ?, updated_at = ? WHERE scope = ?`
  )
    .bind(enabled, passcodeHash, salt, isDefault, autoLockMinutes, pauseOnLock, now, scope)
    .run();

  // If password changed or lock was just enabled, revoke all other users' sessions
  if (body.newPasscode?.trim() || (enabled === 1 && existing.enabled === 0)) {
    await c.env.DB.prepare(`DELETE FROM lock_sessions WHERE scope = ? AND user_id != ?`)
      .bind(scope, userId)
      .run();
  }

  // Keep the configuring user unlocked when they enable a lock so they don't immediately lock themselves out
  let issuedToken: string | undefined;
  if (enabled === 1) {
    const existingToken = getScopeToken(c, scope);
    if (!existingToken) {
      issuedToken = randomToken(24);
      const tokenHash = await sha256Hex(issuedToken);
      await c.env.DB.prepare(
        `INSERT INTO lock_sessions (token_hash, scope, user_id, unlocked_at, expires_at) VALUES (?, ?, ?, ?, ?)`
      )
        .bind(tokenHash, scope, userId, now, now + 1000 * 60 * 60 * 12)
        .run();
      const cookieName = scope === 'global' ? 'dune_global_token' : 'dune_dash_token';
      setCookie(c, cookieName, issuedToken, {
        path: '/',
        httpOnly: true,
        sameSite: 'Lax',
        maxAge: 60 * 60 * 12,
      });
    }
  }

  const updatedLock = await resolveLockPublicState(c, scope);
  publishRealtimeEvent('lock:updated', { scope });
  return c.json({
    ok: true,
    lock: { ...updatedLock, unlocked: enabled === 0 ? true : Boolean(updatedLock.unlocked) },
  }, 200, { 'Cache-Control': 'no-store' });
});

// Dashboard / Creator Admin Endpoints (Protected by Dashboard Lock)
async function requireDashboardAccess(c: Context<{ Bindings: Env; Variables: AppVariables }>) {
  const dashLock = await resolveLockPublicState(c, 'dashboard');
  if (dashLock.enabled && !dashLock.unlocked) {
    return c.json({ error: 'Dashboard Lock active. Unlock to access management controls.', code: 'DASHBOARD_LOCKED' }, 423);
  }
  return null;
}

app.get('/api/admin/analytics', async (c) => {
  const blocked = await requireDashboardAccess(c);
  if (blocked) return blocked;

  const userId = c.get('userId');
  const now = Date.now();
  const weekAgo = now - 1000 * 60 * 60 * 24 * 7;

  // Split into two parallel groups: cheap aggregates + heavier lists
  const [totalsRow, sessionsRow, algo, feedbackRes, recentLogRes] = await Promise.all([
    // Single aggregate query instead of fetching every track row
    c.env.DB.prepare(`
      SELECT
        COUNT(*) as tracks,
        SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END) as published_tracks,
        SUM(play_count) as total_plays,
        SUM(complete_count) as total_completes,
        SUM(favorite_count) as total_favorites,
        SUM(audio_size) as total_storage_bytes
      FROM tracks`
    ).first<{
      tracks: number; published_tracks: number; total_plays: number;
      total_completes: number; total_favorites: number; total_storage_bytes: number;
    }>(),
    c.env.DB.prepare(`SELECT COUNT(*) as cnt FROM lock_sessions WHERE scope = 'global' AND expires_at > ?`)
      .bind(now).first<{ cnt: number }>(),
    getAlgorithmConfig(c.env),
    c.env.DB.prepare(
      `SELECT id, user_id, user_name, category, rating, message, context, status, created_at
       FROM feedback ORDER BY created_at DESC LIMIT 100`
    ).all<FeedbackRow>(),
    c.env.DB.prepare(
      `SELECT pe.id, pe.track_id, t.title as track_title, pe.event_type, pe.completion_ratio, pe.created_at
       FROM play_events pe LEFT JOIN tracks t ON t.id = pe.track_id
       ORDER BY pe.created_at DESC LIMIT 25`
    ).all<{ id: string; track_id: string; track_title: string | null; event_type: string; completion_ratio: number; created_at: number; }>(),
  ]);

  // Fetch allTracks and events for trending in parallel, only after aggregates
  const [tracksRes, favsRes, eventsRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, title, artist, album, genre, mood, tags_json, duration_sec, bpm,
              audio_key, audio_mime, audio_size, bitrate_kbps,
              cover_key, cover_mime, cover_palette, uploader_id, status, is_seed,
              play_count, complete_count, skip_count, favorite_count, created_at, updated_at
       FROM tracks ORDER BY created_at DESC`
    ).all<TrackRow>(),
    c.env.DB.prepare(`SELECT track_id FROM favorites WHERE user_id = ?`).bind(userId).all<{ track_id: string }>(),
    c.env.DB.prepare(
      `SELECT track_id, user_id, event_type, completion_ratio, created_at FROM play_events
       WHERE created_at > ? ORDER BY created_at DESC LIMIT 300`
    ).bind(weekAgo).all<PlayEventRow>(),
  ]);

  const favSet = new Set(favsRes.results.map((f) => f.track_id));
  const allTracks = tracksRes.results.map((r) => mapTrack(r, favSet));

  const t = totalsRow!;
  const totals = {
    tracks: t.tracks ?? 0,
    publishedTracks: t.published_tracks ?? 0,
    totalPlays: t.total_plays ?? 0,
    totalCompletes: t.total_completes ?? 0,
    totalFavorites: t.total_favorites ?? 0,
    totalStorageBytes: t.total_storage_bytes ?? 0,
    avgCompletionRate: (t.total_plays ?? 0) > 0
      ? Number(((t.total_completes ?? 0) / t.total_plays).toFixed(3)) : 0,
    activeGlobalSessions: sessionsRow?.cnt ?? 0,
  };

  const topTrending = computeTrendingFeed(
    allTracks.filter((t) => t.status === 'published'),
    eventsRes.results,
    algo
  ).slice(0, 6);

  const feedback = feedbackRes.results.map(mapFeedback);
  const newCount = feedback.filter((f) => f.status === 'new').length;
  const avgRating = feedback.length > 0
    ? Number((feedback.reduce((s, f) => s + f.rating, 0) / feedback.length).toFixed(1)) : 0;

  const payload: DashboardAnalytics = {
    totals,
    topTrending,
    recentEvents: recentLogRes.results.map((e) => ({
      id: e.id,
      trackId: e.track_id,
      trackTitle: e.track_title ?? 'Unknown Track',
      eventType: e.event_type,
      completionRatio: Number((e.completion_ratio * 100).toFixed(0)),
      createdAt: e.created_at,
    })),
    feedback,
    feedbackSummary: { total: feedback.length, newCount, avgRating },
    algorithm: algo,
  };

  return c.json({ analytics: payload, allTracks });
});

app.patch('/api/admin/tracks/:id', async (c) => {
  const blocked = await requireDashboardAccess(c);
  if (blocked) return blocked;

  const id = c.req.param('id');
  const body = await c.req.json<{
    title?: string;
    artist?: string;
    album?: string;
    genre?: string;
    mood?: string;
    bpm?: number | null;
    tags?: string[];
    status?: TrackStatus;
  }>();

  const existing = await c.env.DB.prepare(`SELECT * FROM tracks WHERE id = ?`).bind(id).first<TrackRow>();
  if (!existing) return c.json({ error: 'Track not found' }, 404);

  const nextBpm =
    body.bpm !== undefined
      ? body.bpm && body.bpm >= 40 && body.bpm <= 240
        ? Math.round(body.bpm)
        : null
      : existing.bpm;
  const nextTagsJson = Array.isArray(body.tags)
    ? JSON.stringify(body.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 10))
    : existing.tags_json;

  const now = Date.now();
  await c.env.DB.prepare(
    `UPDATE tracks SET title = ?, artist = ?, album = ?, genre = ?, mood = ?, bpm = ?, tags_json = ?, status = ?, updated_at = ? WHERE id = ?`
  )
    .bind(
      body.title?.trim() || existing.title,
      body.artist?.trim() || existing.artist,
      body.album?.trim() || existing.album,
      body.genre?.trim() || existing.genre,
      body.mood?.trim() || existing.mood,
      nextBpm,
      nextTagsJson,
      body.status === 'hidden' ? 'hidden' : body.status === 'published' ? 'published' : existing.status,
      now,
      id
    )
    .run();

  audioMetaCache.delete(id);
  const updated = await c.env.DB.prepare(`SELECT * FROM tracks WHERE id = ?`).bind(id).first<TrackRow>();
  publishRealtimeEvent('catalog:updated', { trackId: id });
  bumpSync(c.env, c.executionCtx);
  return c.json({ track: updated ? mapTrack(updated, new Set()) : null });
});

app.delete('/api/admin/tracks/:id', async (c) => {
  const blocked = await requireDashboardAccess(c);
  if (blocked) return blocked;

  const id = c.req.param('id');
  const existing = await c.env.DB.prepare(
    `SELECT audio_key, cover_key FROM tracks WHERE id = ?`
  )
    .bind(id)
    .first<{ audio_key: string; cover_key: string | null }>();
  if (!existing) return c.json({ error: 'Track not found' }, 404);

  // Delete from R2 first (non-fatal if already missing)
  await Promise.all([
    c.env.MEDIA_BUCKET.delete(existing.audio_key).catch(() => undefined),
    existing.cover_key
      ? c.env.MEDIA_BUCKET.delete(existing.cover_key).catch(() => undefined)
      : Promise.resolve(),
  ]);

  // Single atomic batch — cascades all related rows in one round-trip
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM play_events WHERE track_id = ?`).bind(id),
    c.env.DB.prepare(`DELETE FROM playlist_tracks WHERE track_id = ?`).bind(id),
    c.env.DB.prepare(`DELETE FROM favorites WHERE track_id = ?`).bind(id),
    c.env.DB.prepare(`DELETE FROM tracks WHERE id = ?`).bind(id),
  ]);

  // Evict from in-memory audio meta cache immediately
  audioMetaCache.delete(id);

  publishRealtimeEvent('catalog:updated', { trackId: id, deleted: true });
  bumpSync(c.env, c.executionCtx);
  return c.json({ ok: true, id });
});

app.post('/api/admin/maintenance/cleanup', async (c) => {
  const blocked = await requireDashboardAccess(c);
  if (blocked) return blocked;
  const stats = await pruneDatabase(c.env);
  publishRealtimeEvent('catalog:updated', { cleanup: true });
  bumpSync(c.env, c.executionCtx);
  return c.json({ ok: true, stats });
});

app.put('/api/admin/algorithm', async (c) => {
  const blocked = await requireDashboardAccess(c);
  if (blocked) return blocked;

  const body = await c.req.json<Partial<AlgorithmConfig>>();
  const cur = await getAlgorithmConfig(c.env);
  const clamp = (val: unknown, fallback: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
  };

  const next: AlgorithmConfig = {
    velocityWeight: clamp(body.velocityWeight, cur.velocityWeight),
    completionWeight: clamp(body.completionWeight, cur.completionWeight),
    favoriteWeight: clamp(body.favoriteWeight, cur.favoriteWeight),
    freshnessWeight: clamp(body.freshnessWeight, cur.freshnessWeight),
    similarityGenreWeight: clamp(body.similarityGenreWeight, cur.similarityGenreWeight),
    similarityMoodWeight: clamp(body.similarityMoodWeight, cur.similarityMoodWeight),
    similarityArtistWeight: clamp(body.similarityArtistWeight, cur.similarityArtistWeight),
    similarityBpmWeight: clamp(body.similarityBpmWeight, cur.similarityBpmWeight),
  };

  await c.env.DB.prepare(
    `UPDATE algorithm_settings SET
      velocity_weight = ?, completion_weight = ?, favorite_weight = ?, freshness_weight = ?,
      similarity_genre_weight = ?, similarity_mood_weight = ?, similarity_artist_weight = ?, similarity_bpm_weight = ?,
      updated_at = ?
     WHERE id = 'default'`
  )
    .bind(
      next.velocityWeight,
      next.completionWeight,
      next.favoriteWeight,
      next.freshnessWeight,
      next.similarityGenreWeight,
      next.similarityMoodWeight,
      next.similarityArtistWeight,
      next.similarityBpmWeight,
      Date.now()
    )
    .run();

  cachedAlgo = { value: next, cachedAt: Date.now() };
  publishRealtimeEvent('catalog:updated', { algorithm: true });
  bumpSync(c.env, c.executionCtx);
  return c.json({ ok: true, algorithm: next });
});

// Admin Lock-All & WebApp Settings (Protected by Dashboard Lock)
app.post('/api/admin/locks/global/lock-all', async (c) => {
  const blocked = await requireDashboardAccess(c);
  if (blocked) return blocked;

  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM lock_sessions WHERE scope = 'global'`),
    c.env.DB.prepare(`UPDATE lock_states SET enabled = 1, updated_at = ? WHERE scope = 'global'`).bind(now),
  ]);

  setCookie(c, 'dune_global_token', '', { path: '/', maxAge: 0 });
  publishRealtimeEvent('lock:updated', { scope: 'global', allUsers: true });

  const lock = await resolveLockPublicState(c, 'global');
  return c.json({ ok: true, lock: { ...lock, enabled: true, unlocked: false } });
});

app.get('/api/admin/settings', async (c) => {
  const blocked = await requireDashboardAccess(c);
  if (blocked) return blocked;
  const appSettings = await getAppSettings(c.env);
  return c.json({ appSettings });
});

app.put('/api/admin/settings', async (c) => {
  const blocked = await requireDashboardAccess(c);
  if (blocked) return blocked;

  const body = await c.req.json<Partial<AppSettings>>();
  const cur = await getAppSettings(c.env);
  const uploadsEnabled = body.uploadsEnabled !== undefined ? Boolean(body.uploadsEnabled) : cur.uploadsEnabled;
  const appName = body.appName !== undefined && body.appName.trim() ? body.appName.trim().slice(0, 32) : cur.appName;
  const now = Date.now();

  await c.env.DB.prepare(`UPDATE app_settings SET uploads_enabled = ?, app_name = ?, updated_at = ? WHERE id = 'default'`)
    .bind(uploadsEnabled ? 1 : 0, appName, now)
    .run();

  cachedAppSettings = { value: { uploadsEnabled, appName }, cachedAt: now };
  publishRealtimeEvent('catalog:updated', { settings: true });
  bumpSync(c.env, c.executionCtx);
  return c.json({ ok: true, appSettings: { uploadsEnabled, appName } });
});

// User Feedback Submission (Visible inside Studio Dashboard)
app.post('/api/feedback', async (c) => {
  const globalLock = await resolveLockPublicState(c, 'global');
  if (globalLock.enabled && !globalLock.unlocked) {
    return c.json({ error: 'Application is locked', code: 'GLOBAL_LOCKED' }, 423);
  }

  const userId = c.get('userId');
  const defaultName = c.get('userName');
  const body = await c.req.json<{
    userName?: string;
    category?: string;
    rating?: number;
    message?: string;
    context?: string;
  }>();

  const message = String(body.message ?? '').trim().slice(0, 1200);
  if (message.length < 3) {
    return c.json({ error: 'Please write at least a short feedback message.' }, 400);
  }

  const category: FeedbackCategory = ['bug', 'feature', 'ui', 'audio', 'other'].includes(String(body.category))
    ? (String(body.category) as FeedbackCategory)
    : 'other';
  const rawRating = Number(body.rating);
  const rating = Number.isFinite(rawRating) ? Math.min(5, Math.max(1, Math.round(rawRating))) : 5;
  const userName = String(body.userName ?? '').trim().slice(0, 48) || defaultName;
  const context = String(body.context ?? 'discover').trim().slice(0, 64) || 'discover';
  const id = `fb_${randomToken(8)}`;
  const now = Date.now();

  await c.env.DB.prepare(
    `INSERT INTO feedback (id, user_id, user_name, category, rating, message, context, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'new', ?)`
  )
    .bind(id, userId, userName, category, rating, message, context, now)
    .run();

  publishRealtimeEvent('catalog:updated', { feedbackId: id });
  bumpSync(c.env, c.executionCtx);
  const item: FeedbackDTO = {
    id,
    userId,
    userName,
    category,
    rating,
    message,
    context,
    status: 'new',
    createdAt: now,
  };
  return c.json({ feedback: item }, 201);
});

app.patch('/api/admin/feedback/:id', async (c) => {
  const blocked = await requireDashboardAccess(c);
  if (blocked) return blocked;

  const id = c.req.param('id');
  const body = await c.req.json<{ status?: FeedbackStatus }>();
  const status: FeedbackStatus = ['new', 'reviewed', 'resolved'].includes(String(body.status))
    ? (String(body.status) as FeedbackStatus)
    : 'reviewed';

  const existing = await c.env.DB.prepare(`SELECT id FROM feedback WHERE id = ?`).bind(id).first<{ id: string }>();
  if (!existing) return c.json({ error: 'Feedback not found' }, 404);

  await c.env.DB.prepare(`UPDATE feedback SET status = ? WHERE id = ?`).bind(status, id).run();
  publishRealtimeEvent('catalog:updated', { feedbackId: id, status });
  bumpSync(c.env, c.executionCtx);
  return c.json({ ok: true, id, status });
});

app.delete('/api/admin/feedback/:id', async (c) => {
  const blocked = await requireDashboardAccess(c);
  if (blocked) return blocked;

  const id = c.req.param('id');
  await c.env.DB.prepare(`DELETE FROM feedback WHERE id = ?`).bind(id).run();
  publishRealtimeEvent('catalog:updated', { feedbackId: id, deleted: true });
  bumpSync(c.env, c.executionCtx);
  return c.json({ ok: true, id });
});

// Fallback to Cloudflare Assets for SPA routes
app.all('*', async (c) => {
  const path = c.req.path;
  if (path === '/sw.js' || /\.(js|css|map|ico|png|svg|woff2?)$/i.test(path)) {
    return c.text('Not Found', 404);
  }
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('Not Found', 404);
});

export default app;
