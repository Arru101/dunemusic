export type LockScope = 'global' | 'dashboard';

export type TrackStatus = 'published' | 'hidden';

export type RepeatMode = 'off' | 'queue' | 'one';

export type FeedbackCategory = 'bug' | 'feature' | 'ui' | 'audio' | 'other';

export type FeedbackStatus = 'new' | 'reviewed' | 'resolved';

export interface FeedbackDTO {
  id: string;
  userId: string;
  userName: string;
  category: FeedbackCategory;
  rating: number;
  message: string;
  context: string;
  status: FeedbackStatus;
  createdAt: number;
}

export interface TrackDTO {
  id: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  mood: string;
  tags: string[];
  durationSec: number;
  bpm: number | null;
  audioUrl: string;
  audioMime: string;
  audioSize: number;
  bitrateKbps: number;
  coverUrl: string | null;
  coverPalette: string;
  uploaderId: string;
  status: TrackStatus;
  isSeed: boolean;
  playCount: number;
  completeCount: number;
  skipCount: number;
  favoriteCount: number;
  isFavorited: boolean;
  createdAt: number;
  updatedAt: number;
  score?: number;
  reason?: string;
}

export interface PlaylistDTO {
  id: string;
  name: string;
  description: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface LockPublicState {
  scope: LockScope;
  enabled: boolean;
  unlocked: boolean;
  isDefaultPasscode: boolean;
  failedAttempts: number;
  maxAttempts: number;
  cooldownSeconds: number;
  lockedUntil: number;
  autoLockMinutes: number;
  pauseOnLock: boolean;
}

export interface AlgorithmConfig {
  velocityWeight: number;
  completionWeight: number;
  favoriteWeight: number;
  freshnessWeight: number;
  similarityGenreWeight: number;
  similarityMoodWeight: number;
  similarityArtistWeight: number;
  similarityBpmWeight: number;
}

export interface AppSettings {
  uploadsEnabled: boolean;
  appName: string;
}

export interface R2OpCounters {
  month: string;
  classA: number;
  classB: number;
}

export interface BootstrapResponse {
  user: {
    id: string;
    displayName: string;
  };
  tracks: TrackDTO[];
  trending: TrackDTO[];
  favorites: string[];
  playlists: PlaylistDTO[];
  locks: {
    global: LockPublicState;
    dashboard: LockPublicState;
  };
  algorithm: AlgorithmConfig;
  appSettings: AppSettings;
  genres: string[];
  r2Ops: R2OpCounters;
}

export interface SmartQueueResponse {
  items: TrackDTO[];
}

export interface DashboardAnalytics {
  totals: {
    tracks: number;
    publishedTracks: number;
    totalPlays: number;
    totalCompletes: number;
    totalFavorites: number;
    totalStorageBytes: number;
    avgCompletionRate: number;
    activeGlobalSessions?: number;
  };
  topTrending: TrackDTO[];
  recentEvents: Array<{
    id: string;
    trackId: string;
    trackTitle: string;
    eventType: string;
    completionRatio: number;
    createdAt: number;
  }>;
  feedback?: FeedbackDTO[];
  feedbackSummary?: {
    total: number;
    newCount: number;
    avgRating: number;
  };
  algorithm: AlgorithmConfig;
}
