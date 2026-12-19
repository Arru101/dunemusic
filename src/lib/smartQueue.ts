import type { TrackDTO } from '../../shared/types';

function bpmSimilarity(a?: number | null, b?: number | null): number {
  if (!a || !b || a <= 0 || b <= 0) return 0.5;
  const direct = Math.abs(a - b);
  const half = Math.abs(a - b * 2);
  const dbl = Math.abs(a * 2 - b);
  const best = Math.min(direct, half + 6, dbl + 6);
  return Math.max(0, 1 - best / 45);
}

function qualityScore(track: TrackDTO): number {
  const plays = Math.max(0, track.playCount || 0);
  const completes = Math.max(0, track.completeCount || 0);
  const skips = Math.max(0, track.skipCount || 0);
  const completionRate = Math.min(1, (completes + 1.6) / (plays + 2.5));
  const skipRate = Math.min(1, (skips + 0.5) / (plays + 3));
  return Math.max(0, Math.min(1, completionRate * 0.72 + (1 - skipRate) * 0.28));
}

function buildRecencyMap(recentIds: string[]): Map<string, number> {
  const map = new Map<string, number>();
  recentIds.forEach((id, idx) => {
    if (id && !map.has(id)) map.set(id, idx);
  });
  return map;
}

/**
 * Smart Shuffle picker (Spotify-style weighted dispersion):
 * - Never repeats the current track when alternatives exist
 * - Heavily penalizes recently played tracks (graded by position)
 * - Avoids session-skipped tracks
 * - Spaces out same artist / same album / same genre
 * - Adds controlled randomness among top candidates so every shuffle feels fresh
 */
export function pickSmartShuffleTrack(
  pool: TrackDTO[],
  currentTrack: TrackDTO,
  recentIds: string[],
  skippedIds: Set<string>
): TrackDTO | null {
  const candidates = pool.filter((t) => t.id !== currentTrack.id);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const recency = buildRecencyMap(recentIds);
  const curArtist = currentTrack.artist.toLowerCase();
  const curAlbum = (currentTrack.album || '').trim().toLowerCase();
  const curGenre = currentTrack.genre.toLowerCase();

  const scored = candidates
    .map((track) => {
      const rIdx = recency.get(track.id);
      const recentPenalty = rIdx !== undefined ? Math.max(0.2, 1.4 * Math.exp(-rIdx * 0.3)) : 0;
      const freshBonus = rIdx === undefined ? 0.35 : 0;
      const skipPenalty = skippedIds.has(track.id) ? 1.15 : 0;
      const artistPenalty = track.artist.toLowerCase() === curArtist ? 0.75 : 0;
      const albumPenalty =
        curAlbum && (track.album || '').trim().toLowerCase() === curAlbum ? 0.22 : 0;
      const genrePenalty = track.genre.toLowerCase() === curGenre ? 0.18 : 0;
      const favBoost = track.isFavorited ? 0.12 : 0;
      const qualBoost = qualityScore(track) * 0.14;
      const jitter = Math.random() * 0.48;

      const score =
        1.0 +
        freshBonus +
        favBoost +
        qualBoost +
        jitter -
        recentPenalty -
        skipPenalty -
        artistPenalty -
        albumPenalty -
        genrePenalty;

      return { track, score };
    })
    .sort((a, b) => b.score - a.score);

  // Pick randomly from top 3 (if close) for organic variety without sacrificing quality
  const topSlice = scored.slice(0, Math.min(3, scored.length));
  const bestScore = topSlice[0].score;
  const close = topSlice.filter((c) => bestScore - c.score <= 0.22);
  return close[Math.floor(Math.random() * close.length)].track;
}

/**
 * Instant client-side smart fallback when smartQueue is empty, offline, or still loading.
 * Prefers smooth genre/mood/tag/BPM continuity while avoiding repeats, skips, and artist clustering.
 */
export function pickFallbackNextTrack(
  pool: TrackDTO[],
  currentTrack: TrackDTO,
  recentIds: string[],
  skippedIds: Set<string>
): TrackDTO | null {
  const candidates = pool.filter((t) => t.id !== currentTrack.id);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const recency = buildRecencyMap(recentIds);
  const curArtist = currentTrack.artist.toLowerCase();
  const curAlbum = (currentTrack.album || '').trim().toLowerCase();
  const curGenre = currentTrack.genre.toLowerCase();
  const curMood = currentTrack.mood.toLowerCase();
  const curTags = new Set(currentTrack.tags.map((t) => t.toLowerCase()));

  let best: TrackDTO = candidates[0];
  let bestScore = -Infinity;

  for (const track of candidates) {
    const rIdx = recency.get(track.id);
    const recentPenalty = rIdx !== undefined ? Math.max(0.18, 1.3 * Math.exp(-rIdx * 0.28)) : 0;
    const skipPenalty = skippedIds.has(track.id) ? 1.1 : 0;
    const genreSim = track.genre.toLowerCase() === curGenre ? 0.34 : 0;
    const moodSim = track.mood.toLowerCase() === curMood ? 0.26 : 0;
    const sameArtistPenalty = track.artist.toLowerCase() === curArtist ? 0.28 : 0;
    const sameAlbumPenalty =
      curAlbum && (track.album || '').trim().toLowerCase() === curAlbum ? 0.14 : 0;

    let sharedTags = 0;
    for (const tag of track.tags) {
      if (curTags.has(tag.toLowerCase())) sharedTags++;
    }
    const tagUnion = Math.max(1, curTags.size + track.tags.length - sharedTags);
    const tagSim = (sharedTags / tagUnion) * 0.24;
    const bpmSim = bpmSimilarity(currentTrack.bpm, track.bpm) * 0.18;
    const favBoost = track.isFavorited ? 0.14 : 0;
    const qualBoost = qualityScore(track) * 0.16;

    const score =
      genreSim +
      moodSim +
      tagSim +
      bpmSim +
      favBoost +
      qualBoost -
      recentPenalty -
      skipPenalty -
      sameArtistPenalty -
      sameAlbumPenalty;

    if (score > bestScore) {
      bestScore = score;
      best = track;
    }
  }

  return best;
}

/**
 * Helper to prune expired session skips (30-minute cooldown window).
 */
export function getActiveSkippedIds(skipMap: Map<string, number>, now = Date.now()): Set<string> {
  const ttlMs = 30 * 60 * 1000;
  const active = new Set<string>();
  for (const [id, ts] of skipMap.entries()) {
    if (now - ts <= ttlMs) {
      active.add(id);
    } else {
      skipMap.delete(id);
    }
  }
  return active;
}
