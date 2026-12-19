import type { AlgorithmConfig, TrackDTO } from '../shared/types';

export interface PlayEventRow {
  track_id: string;
  user_id: string;
  event_type: 'play' | 'progress' | 'complete' | 'skip';
  completion_ratio: number;
  created_at: number;
}

/**
 * 1. Trending & Discovery Feed
 * Blends recent play velocity (24h & 7d), completion rate, favorite ratio,
 * and time-decay freshness so new mobile uploads surface fairly alongside hits.
 */
export function computeTrendingFeed(
  tracks: TrackDTO[],
  recentEvents: PlayEventRow[],
  config: AlgorithmConfig,
  now = Date.now()
): TrackDTO[] {
  const dayMs = 1000 * 60 * 60 * 24;
  const recentVelocityByTrack = new Map<string, number>();

  for (const ev of recentEvents) {
    const ageDays = Math.max(0, (now - ev.created_at) / dayMs);
    if (ageDays > 7) continue;
    const decay = ageDays <= 1 ? 1.0 : Math.exp(-(ageDays - 1) * 0.45);
    const weight =
      ev.event_type === 'complete'
        ? 1.25
        : ev.event_type === 'play'
          ? 0.9
          : ev.event_type === 'skip'
            ? -0.35
            : 0.2;
    recentVelocityByTrack.set(
      ev.track_id,
      (recentVelocityByTrack.get(ev.track_id) ?? 0) + weight * decay
    );
  }

  const maxPlays = Math.max(1, ...tracks.map((t) => t.playCount));
  const maxLogPlays = Math.log1p(maxPlays);

  return tracks
    .map((track) => {
      const hoursOld = Math.max(0.25, (now - track.createdAt) / (1000 * 60 * 60));
      const linearPlays = track.playCount / maxPlays;
      const logPlays = Math.log1p(track.playCount) / maxLogPlays;
      const baseVelocity = linearPlays * 0.45 + logPlays * 0.55;
      const recentSignal = Math.min(1, Math.max(0, (recentVelocityByTrack.get(track.id) ?? 0) / 8));
      const velocity = baseVelocity * 0.45 + recentSignal * 0.55;

      // Bayesian-smoothed completion & favorite signals prevent single-play outliers from dominating
      const completionRate = Math.min(1, (track.completeCount + 1.4) / (track.playCount + 2));
      const favoriteRatio = Math.min(1, ((track.favoriteCount + 0.35) * 2.2) / (track.playCount + 1.5));
      // Time-decay freshness gives newly uploaded tracks fair discovery visibility
      const freshness = 1 / Math.pow(hoursOld + 2, 0.55);

      const score =
        velocity * config.velocityWeight +
        completionRate * config.completionWeight +
        favoriteRatio * config.favoriteWeight +
        freshness * config.freshnessWeight;

      const reason =
        hoursOld < 12
          ? 'Fresh upload rising'
          : completionRate >= 0.78
            ? `${Math.round(completionRate * 100)}% completion`
            : 'High play velocity';

      return {
        ...track,
        score: Number(score.toFixed(4)),
        reason,
      };
    })
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
}

/**
 * Time-decay multiplier for user listening events (half-life ~14 days).
 * Recent listens and skips carry stronger weight than weeks-old sessions.
 */
function eventRecencyWeight(createdAt: number, now: number): number {
  const dayMs = 1000 * 60 * 60 * 24;
  const ageDays = Math.max(0, (now - createdAt) / dayMs);
  return Math.exp(-ageDays * 0.05);
}

/**
 * Harmonic tempo similarity supporting normal, half-time, and double-time BPM matches
 * (e.g. 75 BPM flows naturally into 150 BPM).
 */
function computeBpmSimilarity(anchorBpm?: number | null, candidateBpm?: number | null): number {
  if (!anchorBpm || !candidateBpm || anchorBpm <= 0 || candidateBpm <= 0) return 0.5;
  const direct = Math.abs(anchorBpm - candidateBpm);
  const half = Math.abs(anchorBpm - candidateBpm * 2);
  const dbl = Math.abs(anchorBpm * 2 - candidateBpm);
  const bestDiff = Math.min(direct, half + 6, dbl + 6);
  return Math.max(0, 1 - bestDiff / 45);
}

/**
 * Bayesian-smoothed track quality score from completion and skip ratios.
 */
function computeQualityScore(track: TrackDTO): number {
  const plays = Math.max(0, track.playCount || 0);
  const completes = Math.max(0, track.completeCount || 0);
  const skips = Math.max(0, track.skipCount || 0);
  const completionRate = Math.min(1, (completes + 1.6) / (plays + 2.5));
  const skipRate = Math.min(1, (skips + 0.5) / (plays + 3));
  return Math.max(0, Math.min(1, completionRate * 0.72 + (1 - skipRate) * 0.28));
}

/**
 * Builds a time-decayed affinity profile from a user's favorites and play/skip history.
 */
function buildUserAffinity(
  tracks: TrackDTO[],
  userEvents: PlayEventRow[],
  favoriteIds: Set<string>,
  now = Date.now()
) {
  const trackMap = new Map(tracks.map((t) => [t.id, t]));
  const genreScore = new Map<string, number>();
  const moodScore = new Map<string, number>();
  const artistScore = new Map<string, number>();
  const tagScore = new Map<string, number>();
  const skipPenaltyByTrack = new Map<string, number>();

  const addAffinity = (track: TrackDTO, delta: number) => {
    const g = track.genre.toLowerCase();
    const m = track.mood.toLowerCase();
    const a = track.artist.toLowerCase();
    genreScore.set(g, (genreScore.get(g) ?? 0) + delta);
    moodScore.set(m, (moodScore.get(m) ?? 0) + delta);
    artistScore.set(a, (artistScore.get(a) ?? 0) + delta);
    for (const tag of track.tags) {
      const clean = tag.toLowerCase();
      if (clean) tagScore.set(clean, (tagScore.get(clean) ?? 0) + delta * 0.6);
    }
  };

  for (const favId of favoriteIds) {
    const t = trackMap.get(favId);
    if (t) addAffinity(t, 1.6);
  }

  for (const ev of userEvents) {
    const t = trackMap.get(ev.track_id);
    if (!t) continue;
    const decay = eventRecencyWeight(ev.created_at, now);
    if (ev.event_type === 'complete') {
      addAffinity(t, 1.0 * decay);
    } else if (ev.event_type === 'progress' && ev.completion_ratio >= 0.55) {
      addAffinity(t, 0.45 * decay);
    } else if (ev.event_type === 'skip' && ev.completion_ratio < 0.25) {
      addAffinity(t, -0.75 * decay);
      // Stronger penalty for recent skips (decays faster than general taste)
      const skipAgeDays = Math.max(0, (now - ev.created_at) / (1000 * 60 * 60 * 24));
      const skipDecay = Math.exp(-skipAgeDays * 0.25);
      skipPenaltyByTrack.set(
        t.id,
        Math.min(0.95, (skipPenaltyByTrack.get(t.id) ?? 0) + 0.45 * skipDecay)
      );
    }
  }

  return { genreScore, moodScore, artistScore, tagScore, skipPenaltyByTrack };
}

/**
 * 2. Personalization / Up-Next Scoring ("For You")
 * Adjusts track affinity based on completed listens vs early skips and favorites.
 */
function computePersonalizedForYou(
  tracks: TrackDTO[],
  userEvents: PlayEventRow[],
  favoriteIds: Set<string>,
  config: AlgorithmConfig
): TrackDTO[] {
  const { genreScore, moodScore, artistScore, skipPenaltyByTrack } = buildUserAffinity(
    tracks,
    userEvents,
    favoriteIds
  );

  return tracks
    .map((track) => {
      const g = genreScore.get(track.genre.toLowerCase()) ?? 0;
      const m = moodScore.get(track.mood.toLowerCase()) ?? 0;
      const a = artistScore.get(track.artist.toLowerCase()) ?? 0;
      const favBoost = favoriteIds.has(track.id) ? 0.35 : 0;
      const skipPenalty = -(skipPenaltyByTrack.get(track.id) ?? 0) * 0.7;
      const quality = computeQualityScore(track);

      const affinityRaw = Math.tanh((g * 0.4 + m * 0.35 + a * 0.25) / 3);
      const score = 0.5 + affinityRaw * 0.42 + quality * 0.2 + favBoost + skipPenalty;

      let reason = 'Curated for your desert mood';
      if (favoriteIds.has(track.id)) {
        reason = 'In your favorites';
      } else if (a > 1) {
        reason = `Because you like ${track.artist}`;
      } else if (g > 1) {
        reason = `${track.genre} affinity match`;
      } else if (m > 0.8) {
        reason = `${track.mood} vibe match`;
      }

      return {
        ...track,
        score: Number((score + config.favoriteWeight * 0.05).toFixed(4)),
        reason,
      };
    })
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
}

export interface SmartQueueOptions {
  skippedIds?: string[];
  mode?: 'smart' | 'shuffle';
  now?: number;
}

/**
 * 3. Smart Queue & Autoplay (MMR Diversity Re-ranking)
 * Combines:
 * - Audio & metadata similarity (genre, mood, artist, tags, harmonic BPM, duration)
 * - Time-decayed user taste affinity + favorites + Bayesian track quality
 * - Graded recency avoidance (prevents A -> B -> A ping-pong and recent repeats)
 * - Session & recent skip cooldown
 * - Sequential diversity re-ranking (spaces out same artist, album, and long genre streaks)
 * - Optional 'shuffle' mode for Spotify-style smart dispersion shuffle
 */
export function computeSmartQueue(
  anchor: TrackDTO | null,
  candidates: TrackDTO[],
  recentPlayedIds: string[],
  userEvents: PlayEventRow[],
  favoriteIds: Set<string>,
  config: AlgorithmConfig,
  limit = 10,
  options: SmartQueueOptions = {}
): TrackDTO[] {
  const now = options.now ?? Date.now();
  const mode = options.mode === 'shuffle' ? 'shuffle' : 'smart';
  const sessionSkipSet = new Set(options.skippedIds ?? []);

  // Build newest-first recency position map (index 0 = most recently played)
  const recencyIndex = new Map<string, number>();
  recentPlayedIds.forEach((id, idx) => {
    if (id && !recencyIndex.has(id)) recencyIndex.set(id, idx);
  });

  const { genreScore, moodScore, artistScore, tagScore, skipPenaltyByTrack } = buildUserAffinity(
    candidates,
    userEvents,
    favoriteIds,
    now
  );

  const pool = candidates.filter((t) => (!anchor || t.id !== anchor.id) && t.status === 'published');
  if (pool.length === 0) return [];
  if (!anchor && mode === 'smart') {
    return computePersonalizedForYou(pool, userEvents, favoriteIds, config).slice(0, limit);
  }

  const anchorTags = new Set((anchor?.tags ?? []).map((tag) => tag.toLowerCase()));
  const anchorGenre = anchor?.genre.toLowerCase() ?? '';
  const anchorMood = anchor?.mood.toLowerCase() ?? '';
  const anchorArtist = anchor?.artist.toLowerCase() ?? '';

  interface ScoredCandidate {
    track: TrackDTO;
    baseScore: number;
    quality: number;
    genreKey: string;
    moodKey: string;
    artistKey: string;
    albumKey: string;
    reasons: string[];
  }

  // Deterministic seed-free subtle jitter for shuffle so successive refreshes feel fresh
  const scored: ScoredCandidate[] = pool.map((track) => {
    const genreKey = track.genre.toLowerCase();
    const moodKey = track.mood.toLowerCase();
    const artistKey = track.artist.toLowerCase();
    const albumKey = (track.album || '').trim().toLowerCase();

    const genreSim = anchor && genreKey === anchorGenre ? 1 : 0;
    const moodSim = anchor && moodKey === anchorMood ? 1 : 0;
    const artistSim = anchor && artistKey === anchorArtist ? 1 : 0;

    const trackTags = new Set(track.tags.map((t) => t.toLowerCase()));
    let sharedTags = 0;
    let tagAffinityRaw = 0;
    for (const tag of trackTags) {
      if (anchorTags.has(tag)) sharedTags++;
      tagAffinityRaw += tagScore.get(tag) ?? 0;
    }
    const tagUnion = Math.max(1, new Set([...anchorTags, ...trackTags]).size);
    const tagSim = anchor ? sharedTags / tagUnion : 0;

    const bpmSim = anchor ? computeBpmSimilarity(anchor.bpm, track.bpm) : 0.5;
    const durDiff = anchor ? Math.abs((anchor.durationSec || 30) - (track.durationSec || 30)) : 0;
    const durSim = anchor ? Math.max(0, 1 - durDiff / 180) : 0.5;
    const tempoDurationSim = bpmSim * 0.72 + durSim * 0.28;

    const similarityScore = anchor
      ? genreSim * config.similarityGenreWeight +
        moodSim * config.similarityMoodWeight +
        artistSim * config.similarityArtistWeight +
        tempoDurationSim * config.similarityBpmWeight +
        tagSim * 0.25
      : 0.35;

    const quality = computeQualityScore(track);
    const favBoost = favoriteIds.has(track.id) ? 0.16 : 0;
    const userAffinity =
      Math.tanh(
        ((genreScore.get(genreKey) ?? 0) +
          (moodScore.get(moodKey) ?? 0) +
          (artistScore.get(artistKey) ?? 0) +
          tagAffinityRaw * 0.5) /
          4
      ) * 0.16;

    // Graded recency penalty: strongest for just-played tracks (prevents A -> B -> A)
    let recentPenalty = 0;
    const rIdx = recencyIndex.get(track.id);
    if (rIdx !== undefined) {
      recentPenalty = -Math.max(0.18, 1.35 * Math.exp(-rIdx * 0.28));
    }

    // Immediate session skip cooldown + decayed historical skip penalty
    const sessionSkipPenalty = sessionSkipSet.has(track.id) ? -1.1 : 0;
    const histSkipPenalty = -(skipPenaltyByTrack.get(track.id) ?? 0) * 0.65;

    let baseScore: number;
    const reasons: string[] = [];

    if (mode === 'shuffle') {
      // Smart Shuffle: strong anti-repeat, light taste & quality lift, wide dispersion
      const explorationNoise = (Math.random() - 0.5) * 0.65;
      const freshBonus = rIdx === undefined ? 0.25 : 0;
      baseScore =
        0.55 +
        freshBonus +
        quality * 0.14 +
        favBoost * 0.65 +
        userAffinity * 0.55 +
        similarityScore * 0.12 +
        recentPenalty +
        sessionSkipPenalty +
        histSkipPenalty +
        explorationNoise;

      reasons.push('Smart shuffle');
      if (favoriteIds.has(track.id)) reasons.push('Favorite');
      else if (genreSim) reasons.push(track.genre);
    } else {
      // Subtle discovery lift for less-played quality tracks so queues stay fresh
      const discoveryLift = track.playCount <= 3 && quality >= 0.6 ? 0.08 : 0;
      const qualityLift = quality * 0.18;

      baseScore =
        similarityScore +
        qualityLift +
        favBoost +
        userAffinity +
        discoveryLift +
        recentPenalty +
        sessionSkipPenalty +
        histSkipPenalty;

      if (genreSim) reasons.push(track.genre);
      if (moodSim) reasons.push(`${track.mood} mood`);
      if (sharedTags > 0) reasons.push(`${sharedTags} shared tag${sharedTags > 1 ? 's' : ''}`);
      if (bpmSim >= 0.8 && track.bpm) reasons.push(`${track.bpm} BPM`);
      if (artistSim) reasons.push('Same artist');
      if (reasons.length === 0) {
        reasons.push(track.playCount <= 3 ? 'Fresh discovery' : 'Smooth flow');
      }
    }

    return {
      track,
      baseScore,
      quality,
      genreKey,
      moodKey,
      artistKey,
      albumKey,
      reasons,
    };
  });

  // Sequential MMR-style diversity re-ranking so artists/albums/genres don't clump
  const selected: TrackDTO[] = [];
  const remaining = [...scored];
  const artistCounts = new Map<string, number>();
  const albumCounts = new Map<string, number>();
  const genreCounts = new Map<string, number>();

  let prevArtist = anchorArtist;
  let prevAlbum = (anchor?.album || '').trim().toLowerCase();
  let prevGenre = anchorGenre;
  let prevBpm = anchor?.bpm ?? null;
  let genreStreak = anchorGenre ? 1 : 0;

  while (selected.length < limit && remaining.length > 0) {
    let bestIdx = 0;
    let bestEffective = -Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      let effective = cand.baseScore;

      // Strong anti-clustering for back-to-back same artist
      if (prevArtist && cand.artistKey === prevArtist) {
        effective -= mode === 'shuffle' ? 0.95 : 0.42;
      }
      const seenArtist = artistCounts.get(cand.artistKey) ?? 0;
      if (seenArtist > 0) {
        effective -= Math.min(0.45, seenArtist * (mode === 'shuffle' ? 0.25 : 0.14));
      }

      // Moderate spacing for same album
      if (prevAlbum && cand.albumKey && cand.albumKey === prevAlbum) {
        effective -= 0.18;
      }
      const seenAlbum = cand.albumKey ? (albumCounts.get(cand.albumKey) ?? 0) : 0;
      if (seenAlbum > 0) {
        effective -= Math.min(0.24, seenAlbum * 0.1);
      }

      // Prevent 3+ same-genre tracks in a row while keeping cohesion
      if (prevGenre && cand.genreKey === prevGenre) {
        if (mode === 'shuffle') {
          effective -= 0.3;
        } else if (genreStreak >= 2) {
          effective -= 0.22;
        }
      }
      const seenGenre = genreCounts.get(cand.genreKey) ?? 0;
      if (seenGenre >= 2) {
        effective -= (seenGenre - 1) * 0.08;
      }

      // Gentle BPM transition continuity with the immediately preceding track (smart mode)
      if (mode === 'smart' && prevBpm && cand.track.bpm) {
        const flowSim = computeBpmSimilarity(prevBpm, cand.track.bpm);
        effective += (flowSim - 0.5) * 0.14;
      }

      if (effective > bestEffective) {
        bestEffective = effective;
        bestIdx = i;
      }
    }

    const [chosen] = remaining.splice(bestIdx, 1);
    const normalizedScore = Math.max(0, chosen.baseScore);
    const pct = Math.min(99, Math.max(30, Math.round(normalizedScore * 90)));

    selected.push({
      ...chosen.track,
      score: Number(normalizedScore.toFixed(4)),
      reason:
        mode === 'shuffle'
          ? chosen.reasons.slice(0, 2).join(' • ')
          : `${chosen.reasons.slice(0, 2).join(' • ')} • ${pct}% match`,
    });

    artistCounts.set(chosen.artistKey, (artistCounts.get(chosen.artistKey) ?? 0) + 1);
    if (chosen.albumKey) {
      albumCounts.set(chosen.albumKey, (albumCounts.get(chosen.albumKey) ?? 0) + 1);
    }
    genreCounts.set(chosen.genreKey, (genreCounts.get(chosen.genreKey) ?? 0) + 1);

    if (chosen.genreKey === prevGenre) {
      genreStreak++;
    } else {
      genreStreak = 1;
    }
    prevArtist = chosen.artistKey;
    prevAlbum = chosen.albumKey;
    prevGenre = chosen.genreKey;
    prevBpm = chosen.track.bpm ?? null;
  }

  return selected;
}
