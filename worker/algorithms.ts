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
 * Builds an affinity profile from a user's favorites and play/skip history.
 */
function buildUserAffinity(
  tracks: TrackDTO[],
  userEvents: PlayEventRow[],
  favoriteIds: Set<string>
) {
  const trackMap = new Map(tracks.map((t) => [t.id, t]));
  const genreScore = new Map<string, number>();
  const moodScore = new Map<string, number>();
  const artistScore = new Map<string, number>();
  const tagScore = new Map<string, number>();
  const skippedRecently = new Set<string>();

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
    if (ev.event_type === 'complete') {
      addAffinity(t, 1.0);
    } else if (ev.event_type === 'progress' && ev.completion_ratio >= 0.55) {
      addAffinity(t, 0.45);
    } else if (ev.event_type === 'skip' && ev.completion_ratio < 0.25) {
      addAffinity(t, -0.75);
      skippedRecently.add(t.id);
    }
  }

  return { genreScore, moodScore, artistScore, tagScore, skippedRecently };
}

/**
 * 2. Personalization / Up-Next Scoring ("For You")
 * Adjusts track affinity based on completed listens vs early skips and favorites.
 */
export function computePersonalizedForYou(
  tracks: TrackDTO[],
  userEvents: PlayEventRow[],
  favoriteIds: Set<string>,
  config: AlgorithmConfig
): TrackDTO[] {
  const { genreScore, moodScore, artistScore, skippedRecently } = buildUserAffinity(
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
      const skipPenalty = skippedRecently.has(track.id) ? -0.45 : 0;
      const quality =
        track.playCount > 0 ? Math.min(1, track.completeCount / track.playCount) : 0.7;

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

/**
 * 3. Smart Queue & Autoplay
 * Ranks next tracks using audio/tag similarity (genre, mood, artist, tags, BPM/duration),
 * recently played avoidance, and user favorites/completion affinity.
 */
export function computeSmartQueue(
  anchor: TrackDTO | null,
  candidates: TrackDTO[],
  recentPlayedIds: string[],
  userEvents: PlayEventRow[],
  favoriteIds: Set<string>,
  config: AlgorithmConfig,
  limit = 10
): TrackDTO[] {
  const recentSet = new Set(recentPlayedIds);
  const { genreScore, moodScore, artistScore, tagScore, skippedRecently } = buildUserAffinity(
    candidates,
    userEvents,
    favoriteIds
  );

  const pool = candidates.filter((t) => (!anchor || t.id !== anchor.id) && t.status === 'published');
  if (!anchor) {
    return computePersonalizedForYou(pool, userEvents, favoriteIds, config).slice(0, limit);
  }

  const anchorTags = new Set(anchor.tags.map((tag) => tag.toLowerCase()));

  return pool
    .map((track) => {
      const genreKey = track.genre.toLowerCase();
      const moodKey = track.mood.toLowerCase();
      const artistKey = track.artist.toLowerCase();

      const genreSim = genreKey === anchor.genre.toLowerCase() ? 1 : 0;
      const moodSim = moodKey === anchor.mood.toLowerCase() ? 1 : 0;
      const artistSim = artistKey === anchor.artist.toLowerCase() ? 1 : 0;

      const trackTags = new Set(track.tags.map((t) => t.toLowerCase()));
      let sharedTags = 0;
      let tagAffinityRaw = 0;
      for (const tag of trackTags) {
        if (anchorTags.has(tag)) sharedTags++;
        tagAffinityRaw += tagScore.get(tag) ?? 0;
      }
      const tagUnion = Math.max(1, new Set([...anchorTags, ...trackTags]).size);
      const tagSim = sharedTags / tagUnion;

      let bpmSim = 0.5;
      if (anchor.bpm && track.bpm) {
        const diff = Math.abs(anchor.bpm - track.bpm);
        bpmSim = Math.max(0, 1 - diff / 45);
      }

      const durDiff = Math.abs((anchor.durationSec || 30) - (track.durationSec || 30));
      const durSim = Math.max(0, 1 - durDiff / 180);
      const tempoDurationSim = bpmSim * 0.7 + durSim * 0.3;

      const similarityScore =
        genreSim * config.similarityGenreWeight +
        moodSim * config.similarityMoodWeight +
        artistSim * config.similarityArtistWeight +
        tempoDurationSim * config.similarityBpmWeight +
        tagSim * 0.25;

      const favBoost = favoriteIds.has(track.id) ? 0.18 : 0;
      const userAffinity =
        Math.tanh(
          ((genreScore.get(genreKey) ?? 0) +
            (moodScore.get(moodKey) ?? 0) +
            (artistScore.get(artistKey) ?? 0) +
            tagAffinityRaw * 0.5) /
            4
        ) * 0.16;

      const recentPenalty = recentSet.has(track.id) ? -0.65 : 0;
      const skipPenalty = skippedRecently.has(track.id) ? -0.35 : 0;

      const totalScore = Math.max(
        0,
        similarityScore + favBoost + userAffinity + recentPenalty + skipPenalty
      );

      const reasons: string[] = [];
      if (artistSim) reasons.push('Same artist');
      if (genreSim) reasons.push(track.genre);
      if (moodSim) reasons.push(`${track.mood} mood`);
      if (sharedTags > 0) reasons.push(`${sharedTags} shared tag${sharedTags > 1 ? 's' : ''}`);
      if (bpmSim >= 0.8 && track.bpm) reasons.push(`${track.bpm} BPM`);
      if (reasons.length === 0) reasons.push('Discovery blend');

      const pct = Math.min(99, Math.max(42, Math.round(totalScore * 95)));
      return {
        ...track,
        score: Number(totalScore.toFixed(4)),
        reason: `${reasons.slice(0, 2).join(' • ')} • ${pct}% match`,
      };
    })
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, limit);
}
