import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  Compass,
  Heart,
  ListMusic,
  Lock,
  MessageSquare,
  Moon,
  Play,
  Plus,
  Search,
  Shield,
  Sun,
  Trash2,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import type { AppSettings, BootstrapResponse, LockPublicState, PlaylistDTO, R2OpCounters, RepeatMode, TrackDTO } from '../shared/types';
import { api } from './lib/api';
import { getActiveSkippedIds, pickFallbackNextTrack, pickSmartShuffleTrack } from './lib/smartQueue';
import { downloadTrackForOffline, getCachedOfflineTrackUrls, resolveOfflineAudioSrc } from './lib/download';
import { ToastContainer, type ToastItem } from './components/ToastContainer';
import { GlobalLockOverlay, GlobalLockSettingsModal } from './components/LockScreens';
import { DuneLogo } from './components/DuneLogo';
import { GenreSlider } from './components/GenreSlider';
import { TrackList } from './components/TrackList';
import { PlayerBar } from './components/PlayerBar';
import { R2StorageBanner } from './components/R2StorageBanner';
import { RecentPlayedCds } from './components/RecentPlayedCds';

// Code-split heavy studio dashboard & secondary modals for faster mobile startup
const DashboardView = lazy(() =>
  import('./components/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const UploadModal = lazy(() =>
  import('./components/UploadModal').then((m) => ({ default: m.UploadModal }))
);
const FeedbackModal = lazy(() =>
  import('./components/FeedbackModal').then((m) => ({ default: m.FeedbackModal }))
);
const QueueDrawer = lazy(() =>
  import('./components/QueueDrawer').then((m) => ({ default: m.QueueDrawer }))
);

const BOOT_CACHE_KEY = 'dune_boot_cache_v1';
const RECENT_PLAYED_KEY = 'dune_recent_played_v1';
const PLAYBACK_STATE_KEY = 'dune_playback_state_v1';

type ViewTab = 'discover' | 'favorites' | 'playlists' | 'dashboard';

const CURATED_CATEGORIES = [
  'All',
  'Sad',
  'Romantic',
  'Happy',
  'Bhojpuri',
  'Bollywood',
  'Sufi',
  'Lo-Fi',
  'Chill',
  'Ambient',
  'Electronic',
  'Acoustic',
  'Desert Blues',
  'Party',
];

const DEFAULT_LOCK: LockPublicState = {
  scope: 'global',
  enabled: false,
  unlocked: true,
  isDefaultPasscode: true,
  failedAttempts: 0,
  maxAttempts: 5,
  cooldownSeconds: 45,
  lockedUntil: 0,
  autoLockMinutes: 0,
  pauseOnLock: true,
};

export function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return (localStorage.getItem('dune_theme') as 'light' | 'dark') || 'light';
    } catch {
      return 'light';
    }
  });
  const [activeTab, setActiveTab] = useState<ViewTab>('discover');
  const [loading, setLoading] = useState(true);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [realtimeTick, setRealtimeTick] = useState(0);

  const [tracks, setTracks] = useState<TrackDTO[]>([]);
  const [trending, setTrending] = useState<TrackDTO[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistDTO[]>([]);
  const [genres, setGenres] = useState<string[]>([]);

  const [globalLock, setGlobalLock] = useState<LockPublicState>({
    ...DEFAULT_LOCK,
    enabled: true,
    unlocked: false,
  });
  const [dashboardLock, setDashboardLock] = useState<LockPublicState>({
    ...DEFAULT_LOCK,
    scope: 'dashboard',
    enabled: true,
    unlocked: false,
  });
  const [appSettings, setAppSettings] = useState<AppSettings>({
    uploadsEnabled: true,
    appName: 'Dune',
  });
  const [r2Ops, setR2Ops] = useState<R2OpCounters>({ month: '', classA: 0, classB: 0 });

  // Search & Discover category filter
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGenre, setSelectedGenre] = useState('All');

  // Modals & Drawers
  const [uploadOpen, setUploadOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [lockModalOpen, setLockModalOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [playerExpanded, setPlayerExpanded] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [newPlaylistName, setNewPlaylistName] = useState('');

  // Audio Player + Web Audio Analyser for live waves
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const preloadRef = useRef<HTMLAudioElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);

  const [currentTrack, setCurrentTrack] = useState<TrackDTO | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(() => {
    try {
      const saved = localStorage.getItem('dune_volume');
      const n = saved !== null ? Number(saved) : 0.85;
      return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.85;
    } catch {
      return 0.85;
    }
  });
  const [muted, setMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('off');

  const [manualQueue, setManualQueue] = useState<TrackDTO[]>([]);
  const [smartQueue, setSmartQueue] = useState<TrackDTO[]>([]);
  const [loadingSmart, setLoadingSmart] = useState(false);
  const [playHistory, setPlayHistory] = useState<TrackDTO[]>([]);
  const [downloadingIds, setDownloadingIds] = useState<Set<string>>(new Set());
  const [downloadedUrls, setDownloadedUrls] = useState<Set<string>>(new Set());
  const offlineBlobRevokeRef = useRef<(() => void) | null>(null);
  const progressReportedRef = useRef<Set<string>>(new Set());
  const durationSyncedRef = useRef<Set<string>>(new Set());
  // Tracks songs skipped early in the current session (30m cooldown)
  const sessionSkippedRef = useRef<Map<string, number>>(new Map());
  // Throttle onTimeUpdate to one React state update per animation frame
  const timeUpdateRafRef = useRef<number>(0);
  const lastTimeUpdateRef = useRef<number>(-1);
  // Track whether we pushed a history entry for the expanded player
  const expandedHistoryRef = useRef(false);
  const restoredPlaybackRef = useRef(false);
  const pendingRestoreSeekRef = useRef<number | null>(null);
  const lastSavedPlaybackTimeRef = useRef<number>(-1);
  const currentTrackRef = useRef<TrackDTO | null>(null);
  const isPlayingRef = useRef(false);
  const fadeRafRef = useRef<number>(0);
  const volumeRef = useRef(volume);
  const [sleepTimerMode, setSleepTimerMode] = useState<'off' | '15' | '30' | '60' | 'end'>('off');
  const [sleepTimerEndsAt, setSleepTimerEndsAt] = useState<number | null>(null);
  const [sleepTimerRemainingMin, setSleepTimerRemainingMin] = useState<number | null>(null);

  useEffect(() => {
    volumeRef.current = volume;
  }, [volume]);

  const fadeAudioVolume = useCallback((target: number, durationMs: number, onDone?: () => void) => {
    const audio = audioRef.current;
    if (!audio) {
      onDone?.();
      return;
    }
    if (fadeRafRef.current) {
      window.cancelAnimationFrame(fadeRafRef.current);
      fadeRafRef.current = 0;
    }
    const startVol = audio.volume;
    const clampedTarget = Math.min(1, Math.max(0, target));
    if (durationMs <= 0 || Math.abs(startVol - clampedTarget) < 0.01) {
      audio.volume = clampedTarget;
      onDone?.();
      return;
    }
    const startAt = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - startAt) / durationMs);
      // Ease-out curve for natural volume transition
      const eased = 1 - Math.pow(1 - t, 2);
      if (audioRef.current) {
        audioRef.current.volume = Math.min(1, Math.max(0, startVol + (clampedTarget - startVol) * eased));
      }
      if (t < 1) {
        fadeRafRef.current = window.requestAnimationFrame(tick);
      } else {
        fadeRafRef.current = 0;
        onDone?.();
      }
    };
    fadeRafRef.current = window.requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    return () => {
      if (fadeRafRef.current) window.cancelAnimationFrame(fadeRafRef.current);
    };
  }, []);

  const broadcastRef = useRef<BroadcastChannel | null>(null);
  const lastSyncRef = useRef<{ version: number; trackCount: number; lastUpdated: number }>({
    version: 0,
    trackCount: 0,
    lastUpdated: 0,
  });

  const savePlaybackState = useCallback((trackId: string, time: number, playing: boolean) => {
    try {
      localStorage.setItem(
        PLAYBACK_STATE_KEY,
        JSON.stringify({
          trackId,
          time: Number.isFinite(time) && time > 0 ? Number(time.toFixed(2)) : 0,
          wasPlaying: playing,
          updatedAt: Date.now(),
        })
      );
    } catch {
      // ignore storage errors
    }
  }, []);

  const restorePlaybackFromCatalog = useCallback((catalog: TrackDTO[]) => {
    if (restoredPlaybackRef.current || currentTrackRef.current || catalog.length === 0) return;
    try {
      const raw = localStorage.getItem(PLAYBACK_STATE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as { trackId?: string; time?: number; wasPlaying?: boolean };
      if (!saved?.trackId) return;
      const match = catalog.find((t) => t.id === saved.trackId);
      if (!match) return;

      restoredPlaybackRef.current = true;
      const savedTime = Number.isFinite(saved.time) && (saved.time ?? 0) > 0 ? Number(saved.time) : 0;
      const dur = match.durationSec || 0;
      const clampedTime = dur > 0 ? Math.min(savedTime, Math.max(0, dur - 0.25)) : savedTime;

      setCurrentTrack(match);
      setDuration(dur);
      setCurrentTime(clampedTime);
      pendingRestoreSeekRef.current = clampedTime;

      const audio = audioRef.current;
      if (audio) {
        resolveOfflineAudioSrc(match.audioUrl).then((resolved) => {
          if (currentTrackRef.current?.id !== match.id) {
            resolved.revoke?.();
            return;
          }
          offlineBlobRevokeRef.current?.();
          offlineBlobRevokeRef.current = resolved.revoke ?? null;
          audio.src = resolved.src;
          if (saved.wasPlaying) {
            audio.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
          }
        });
      }
    } catch {
      // ignore corrupted storage
    }
  }, []);

  useEffect(() => {
    currentTrackRef.current = currentTrack;
  }, [currentTrack]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    const flushPlayback = () => {
      const tr = currentTrackRef.current;
      const audio = audioRef.current;
      if (tr && audio) {
        savePlaybackState(tr.id, audio.currentTime || 0, !audio.paused);
      }
    };
    window.addEventListener('pagehide', flushPlayback);
    window.addEventListener('beforeunload', flushPlayback);
    return () => {
      window.removeEventListener('pagehide', flushPlayback);
      window.removeEventListener('beforeunload', flushPlayback);
    };
  }, [savePlaybackState]);

  const addToast = useCallback((title: string, message?: string, tone: 'success' | 'error' | 'info' = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, title, message, tone }]);
  }, []);

  useEffect(() => {
    getCachedOfflineTrackUrls().then(setDownloadedUrls).catch(() => undefined);
    return () => {
      offlineBlobRevokeRef.current?.();
      offlineBlobRevokeRef.current = null;
    };
  }, []);

  const handleDownloadTrack = useCallback(
    async (track: TrackDTO) => {
      if (downloadingIds.has(track.id)) return;
      setDownloadingIds((prev) => new Set(prev).add(track.id));
      try {
        await downloadTrackForOffline(track);
        setDownloadedUrls((prev) => new Set(prev).add(track.audioUrl));
        addToast('Downloaded', `${track.title} — saved for offline`, 'success');
      } catch (err) {
        addToast('Download failed', (err as Error).message, 'error');
      } finally {
        setDownloadingIds((prev) => {
          const next = new Set(prev);
          next.delete(track.id);
          return next;
        });
      }
    },
    [addToast, downloadingIds]
  );

  const ensureAudioAnalyser = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audioCtxRef.current) {
      try {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new Ctx();
        const source = ctx.createMediaElementSource(audio);
        const node = ctx.createAnalyser();
        node.fftSize = 128;
        node.smoothingTimeConstant = 0.78;
        source.connect(node);
        node.connect(ctx.destination);
        audioCtxRef.current = ctx;
        setAnalyser(node);
      } catch {
        // Fallback organic wave animation stays active
      }
    }
    if (audioCtxRef.current?.state === 'suspended') {
      await audioCtxRef.current.resume().catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.volume = volume;
      audio.muted = muted;
    }
    try {
      localStorage.setItem('dune_volume', String(volume));
    } catch {
      // ignore storage errors
    }
  }, [volume, muted]);

  useEffect(() => {
    if (playerExpanded) {
      if (!expandedHistoryRef.current) {
        window.history.pushState({ duneExpanded: true }, '');
        expandedHistoryRef.current = true;
      }
      const onPopState = () => {
        expandedHistoryRef.current = false;
        setPlayerExpanded(false);
      };
      window.addEventListener('popstate', onPopState);
      return () => window.removeEventListener('popstate', onPopState);
    } else if (expandedHistoryRef.current) {
      expandedHistoryRef.current = false;
      if (window.history.state?.duneExpanded) {
        window.history.back();
      }
    }
  }, [playerExpanded]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('dune_theme', theme);
    } catch {
      // ignore restricted storage
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#16120F' : '#F5EFE6');
    }
  }, [theme]);

  // ── Power manager ────────────────────────────────────────────────
  // Pauses all GPU/CPU-heavy work when tab is hidden or battery is low.
  // Sets data-power="eco" on <html> which CSS uses to strip animations.
  useEffect(() => {
    let batteryRef: { removeEventListener: Function } | null = null;

    const setPower = (eco: boolean) => {
      document.documentElement.setAttribute('data-power', eco ? 'eco' : 'full');
    };

    const checkBattery = async () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const nav = navigator as any;
        if (typeof nav.getBattery !== 'function') return;
        const bat = await nav.getBattery();
        batteryRef = bat;
        const apply = () => {
          // eco mode: battery ≤ 20% and not charging
          const eco = !bat.charging && bat.level <= 0.20;
          setPower(eco || document.hidden);
        };
        apply();
        bat.addEventListener('chargingchange', apply);
        bat.addEventListener('levelchange', apply);
      } catch { /* unsupported */ }
    };

    const onVisibility = () => {
      setPower(document.hidden);
      // Also pause the SSE when hidden — the 5s poll wakes it on return
    };

    document.addEventListener('visibilitychange', onVisibility);
    checkBattery();
    setPower(document.hidden);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (batteryRef) {
        try {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const b = batteryRef as any;
          b.removeEventListener?.('chargingchange', () => {});
          b.removeEventListener?.('levelchange', () => {});
        } catch { /* ignore */ }
      }
    };
  }, []);
  // ─────────────────────────────────────────────────────────────────

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      addToast('Online', undefined, 'success');
    };
    const onOffline = () => {
      setOnline(false);
      addToast('Offline', 'Connection lost', 'error');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [addToast]);

  const loadBootstrap = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const data = await api.bootstrap();
        setTracks(data.tracks);
        setTrending(data.trending);
        setPlaylists(data.playlists);
        setGenres(['All', ...data.genres]);
        setGlobalLock(data.locks.global);
        setDashboardLock(data.locks.dashboard);
        if (data.appSettings) {
          setAppSettings(data.appSettings);
          document.title = `${data.appSettings.appName} — Music`;
        }
        if (data.r2Ops) setR2Ops(data.r2Ops);

        if (data.locks.global.enabled && !data.locks.global.unlocked) {
          try {
            localStorage.removeItem(BOOT_CACHE_KEY);
          } catch {
            // ignore
          }
        } else {
          try {
            const snap: Pick<BootstrapResponse, 'tracks' | 'trending' | 'playlists' | 'genres' | 'appSettings' | 'locks'> = {
              tracks: data.tracks,
              trending: data.trending,
              playlists: data.playlists,
              genres: data.genres,
              appSettings: data.appSettings,
              locks: data.locks,
            };
            localStorage.setItem(BOOT_CACHE_KEY, JSON.stringify(snap));
          } catch {
            // ignore quota errors
          }
        }
        if (data.locks.dashboard.enabled && !data.locks.dashboard.unlocked) {
          // dashboard lock state refreshed via bootstrap; cookie auth needs no client token
        }

        if (!(data.locks.global.enabled && !data.locks.global.unlocked)) {
          restorePlaybackFromCatalog(data.tracks);
          const validIds = new Set(data.tracks.map((t) => t.id));
          const trackMap = new Map(data.tracks.map((t) => [t.id, t]));
          setManualQueue((prev) => prev.filter((q) => validIds.has(q.id)));
          setSmartQueue((prev) => prev.filter((q) => validIds.has(q.id)));
          setPlayHistory((prev) => {
            const filtered = prev.filter((q) => validIds.has(q.id));
            if (filtered.length > 0) return filtered;
            try {
              const savedIds = JSON.parse(localStorage.getItem(RECENT_PLAYED_KEY) ?? '[]');
              if (Array.isArray(savedIds)) {
                return savedIds
                  .map((id) => trackMap.get(String(id)))
                  .filter((t): t is TrackDTO => Boolean(t))
                  .slice(0, 25);
              }
            } catch {
              // ignore storage errors
            }
            return filtered;
          });
        }

        setCurrentTrack((prev) => {
          if (!prev) return prev;
          return data.tracks.find((t) => t.id === prev.id) ?? prev;
        });

        if (data.locks.global.enabled && !data.locks.global.unlocked && data.locks.global.pauseOnLock) {
          if (audioRef.current && !audioRef.current.paused) {
            audioRef.current.pause();
            setIsPlaying(false);
          }
        }
      } catch (err) {
        if (!silent) addToast('Load error', (err as Error).message, 'error');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [addToast]
  );

  useEffect(() => {
    let hydrated = false;
    try {
      const raw = localStorage.getItem(BOOT_CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw) as Partial<BootstrapResponse>;
        if (cached.tracks && cached.tracks.length > 0 && cached.locks?.global?.unlocked !== false) {
          setTracks(cached.tracks);
          setTrending(cached.trending ?? cached.tracks);
          setPlaylists(cached.playlists ?? []);
          setGenres(['All', ...(cached.genres ?? [])]);
          if (cached.locks?.global) setGlobalLock(cached.locks.global);
          if (cached.locks?.dashboard) setDashboardLock(cached.locks.dashboard);
          if (cached.appSettings) setAppSettings(cached.appSettings);
          try {
            const savedIds = JSON.parse(localStorage.getItem(RECENT_PLAYED_KEY) ?? '[]');
            if (Array.isArray(savedIds) && savedIds.length > 0) {
              const map = new Map(cached.tracks.map((t) => [t.id, t]));
              setPlayHistory(savedIds.map((id) => map.get(String(id))).filter((t): t is TrackDTO => Boolean(t)).slice(0, 25));
            }
          } catch {
            // ignore
          }
          setLoading(false);
          hydrated = true;
          restorePlaybackFromCatalog(cached.tracks);
        }
      }
    } catch {
      // ignore corrupted cache
    }
    loadBootstrap(hydrated);
  }, [loadBootstrap]);

  const triggerLiveSync = useCallback(() => {
    loadBootstrap(true);
    setRealtimeTick((t) => t + 1);
  }, [loadBootstrap]);

  const notifyOtherTabs = useCallback(() => {
    try {
      broadcastRef.current?.postMessage({ ts: Date.now() });
    } catch {
      // ignore
    }
  }, []);

  // Real-time sync: BroadcastChannel (0ms tabs) + SSE push (/api/events/stream) + lightweight 5s fallback check
  useEffect(() => {
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        const bc = new BroadcastChannel('dune-music-sync');
        broadcastRef.current = bc;
        bc.onmessage = () => triggerLiveSync();
      } catch {
        // ignore in restricted contexts
      }
    }

    let sse: EventSource | null = null;
    let sseErrors = 0;
    if (typeof EventSource !== 'undefined') {
      try {
        sse = new EventSource('/api/events/stream');
        sse.onopen = () => {
          sseErrors = 0;
        };
        sse.onerror = () => {
          sseErrors += 1;
          // If blocked/throttled by antivirus/proxy (e.g. Kaspersky HTTPS scan),
          // close SSE cleanly and rely on the 5s /api/sync/version poll with zero spam.
          if (sseErrors >= 3) {
            sse?.close();
            sse = null;
          }
        };
        sse.addEventListener('sync', (ev) => {
          sseErrors = 0;
          try {
            const msg = JSON.parse((ev as MessageEvent).data) as { type?: string };
            if (msg.type && msg.type !== 'connected') {
              triggerLiveSync();
            }
          } catch {
            // ignore malformed SSE frame
          }
        });
      } catch {
        sse = null;
      }
    }

    const checkVersion = async () => {
      if (document.hidden) return;
      try {
        const v = await api.getSyncVersion();
        const prev = lastSyncRef.current;
        if (
          prev.version !== 0 &&
          (v.version !== prev.version || v.trackCount !== prev.trackCount || v.lastUpdated !== prev.lastUpdated)
        ) {
          lastSyncRef.current = v;
          triggerLiveSync();
        } else {
          lastSyncRef.current = v;
        }
      } catch {
        // ignore poll failure when offline
      }
    };

    checkVersion();
    const versionPoll = window.setInterval(() => {
      // Skip polling entirely when tab is hidden — saves CPU + network
      if (!document.hidden) checkVersion();
    }, 5000);

    let lastVisSync = 0;
    const onVisibility = () => {
      if (!document.hidden && Date.now() - lastVisSync > 2000) {
        lastVisSync = Date.now();
        triggerLiveSync();
      }
    };
    const onUnload = () => {
      sse?.close();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onVisibility);
    window.addEventListener('beforeunload', onUnload);

    return () => {
      broadcastRef.current?.close();
      sse?.close();
      window.clearInterval(versionPoll);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onVisibility);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [triggerLiveSync]);

  const nextCandidate = manualQueue[0] ?? smartQueue[0] ?? null;

  // Smart Queue refresh (passes graded recency history, session skips & active mode)
  const refreshSmartQueue = useCallback(
    async (anchorId: string, recentIds: string[], modeOverride?: 'smart' | 'shuffle') => {
      if (!anchorId) return;
      setLoadingSmart(true);
      try {
        const skippedIds = Array.from(getActiveSkippedIds(sessionSkippedRef.current));
        const res = await api.getSmartQueue(anchorId, recentIds, 8, {
          skippedIds,
          mode: modeOverride ?? (shuffle ? 'shuffle' : 'smart'),
        });
        setSmartQueue(res.items);
      } catch {
        // ignore
      } finally {
        setLoadingSmart(false);
      }
    },
    [shuffle]
  );

  const playTrack = useCallback(
    async (track: TrackDTO, recordSkipForPrevious = true) => {
      const audio = audioRef.current;
      if (!audio) return;
      // Run analyser setup in background — never blocks play
      ensureAudioAnalyser().catch(() => undefined);

      if (currentTrack?.id === track.id) {
        if (audio.paused) {
          try {
            setAudioError(null);
            audio.volume = muted ? 0 : Math.max(0.05, volumeRef.current * 0.15);
            await audio.play();
            setIsPlaying(true);
            if (!muted) fadeAudioVolume(volumeRef.current, 220);
          } catch (err) {
            setIsPlaying(false);
            audio.volume = volumeRef.current;
            if ((err as Error)?.name !== 'NotAllowedError') {
              setAudioError('Tap retry to play.');
            }
          }
        } else {
          if (muted) {
            audio.pause();
            setIsPlaying(false);
          } else {
            fadeAudioVolume(0, 170, () => {
              audio.pause();
              audio.volume = volumeRef.current;
              setIsPlaying(false);
            });
          }
        }
        return;
      }

      if (recordSkipForPrevious && currentTrack && duration > 4 && currentTime / duration < 0.25) {
        sessionSkippedRef.current.set(currentTrack.id, Date.now());
        api
          .recordPlayEvent({
            trackId: currentTrack.id,
            eventType: 'skip',
            listenedSec: currentTime,
            durationSec: duration,
          })
          .catch(() => undefined);
      }
      // Clear cooldown if user plays this track again
      sessionSkippedRef.current.delete(track.id);

      if (currentTrack) {
        setPlayHistory((prev) => {
          const next = [currentTrack, ...prev.filter((t) => t.id !== currentTrack.id)].slice(0, 25);
          try {
            const ids = [track.id, ...next.map((t) => t.id).filter((id) => id !== track.id)].slice(0, 25);
            localStorage.setItem(RECENT_PLAYED_KEY, JSON.stringify(ids));
          } catch {
            // ignore
          }
          return next;
        });
      } else {
        try {
          const prevIds = JSON.parse(localStorage.getItem(RECENT_PLAYED_KEY) ?? '[]');
          const list = Array.isArray(prevIds) ? prevIds.map(String) : [];
          const ids = [track.id, ...list.filter((id) => id !== track.id)].slice(0, 25);
          localStorage.setItem(RECENT_PLAYED_KEY, JSON.stringify(ids));
        } catch {
          // ignore
        }
      }

      setAudioError(null);
      setIsBuffering(true);
      restoredPlaybackRef.current = true;
      pendingRestoreSeekRef.current = null;
      lastSavedPlaybackTimeRef.current = -1;
      setCurrentTrack(track);
      setCurrentTime(0);
      setDuration(track.durationSec || 0);
      savePlaybackState(track.id, 0, true);
      lastTimeUpdateRef.current = -1;
      if (timeUpdateRafRef.current) {
        window.cancelAnimationFrame(timeUpdateRafRef.current);
        timeUpdateRafRef.current = 0;
      }

      offlineBlobRevokeRef.current?.();
      offlineBlobRevokeRef.current = null;
      if (downloadedUrls.has(track.audioUrl) || !navigator.onLine) {
        const resolved = await resolveOfflineAudioSrc(track.audioUrl);
        offlineBlobRevokeRef.current = resolved.revoke ?? null;
        audio.src = resolved.src;
      } else {
        audio.src = track.audioUrl;
      }
      try {
        audio.volume = muted ? 0 : Math.max(0.05, volumeRef.current * 0.12);
        await audio.play();
        setIsPlaying(true);
        if (!muted) fadeAudioVolume(volumeRef.current, 260);
        api
          .recordPlayEvent({
            trackId: track.id,
            eventType: 'play',
            listenedSec: 0,
            // Live element duration when metadata is already loaded; stored value otherwise
            durationSec:
              Number.isFinite(audio.duration) && audio.duration > 0
                ? audio.duration
                : track.durationSec || 0,
          })
          .then(notifyOtherTabs)
          .catch(() => undefined);
      } catch (err) {
        const errName = (err as Error)?.name;
        if (errName === 'AbortError') return;
        setIsPlaying(false);
        setIsBuffering(false);
        if (errName === 'NotAllowedError') {
          addToast('Ready to play', `${track.title} — press Play`, 'info');
        } else {
          setAudioError('Tap retry to play.');
        }
      }

      const recentIds = Array.from(
        new Set([
          track.id,
          ...(currentTrack ? [currentTrack.id] : []),
          ...playHistory.map((t) => t.id),
        ])
      ).slice(0, 15);
      refreshSmartQueue(track.id, recentIds);
    },
    [addToast, currentTrack, currentTime, downloadedUrls, duration, ensureAudioAnalyser, fadeAudioVolume, muted, notifyOtherTabs, playHistory, refreshSmartQueue]
  );

  // Sleep timer countdown & gentle fade-out pause
  useEffect(() => {
    if (sleepTimerMode === 'off' || sleepTimerMode === 'end' || !sleepTimerEndsAt) {
      setSleepTimerRemainingMin(null);
      return;
    }
    const updateRemaining = () => {
      const msLeft = sleepTimerEndsAt - Date.now();
      if (msLeft <= 0) {
        setSleepTimerMode('off');
        setSleepTimerEndsAt(null);
        setSleepTimerRemainingMin(null);
        const audio = audioRef.current;
        if (audio && !audio.paused) {
          fadeAudioVolume(0, 1500, () => {
            audio.pause();
            audio.volume = volumeRef.current;
            setIsPlaying(false);
          });
        }
        addToast('Sleep timer', 'Playback paused gently', 'info');
        return;
      }
      setSleepTimerRemainingMin(Math.max(1, Math.ceil(msLeft / 60000)));
    };
    updateRemaining();
    const interval = window.setInterval(updateRemaining, 15000);
    return () => window.clearInterval(interval);
  }, [addToast, fadeAudioVolume, sleepTimerEndsAt, sleepTimerMode]);

  const handleSetSleepTimer = useCallback(
    (mode: 'off' | '15' | '30' | '60' | 'end') => {
      setSleepTimerMode(mode);
      if (mode === 'off' || mode === 'end') {
        setSleepTimerEndsAt(null);
        setSleepTimerRemainingMin(null);
        if (mode === 'end') addToast('Sleep timer', 'Will stop after this track', 'info');
        else addToast('Sleep timer off', undefined, 'info');
        return;
      }
      const mins = Number(mode);
      setSleepTimerEndsAt(Date.now() + mins * 60 * 1000);
      setSleepTimerRemainingMin(mins);
      addToast('Sleep timer set', `Pausing in ${mins} min`, 'info');
    },
    [addToast]
  );

  const handleNext = useCallback(
    (fromEnded = false) => {
      if (!currentTrack) return;
      if (fromEnded && sleepTimerMode === 'end') {
        setSleepTimerMode('off');
        setSleepTimerEndsAt(null);
        setIsPlaying(false);
        addToast('Sleep timer', 'Stopped at end of track', 'info');
        return;
      }
      if (fromEnded && repeat === 'one') {
        progressReportedRef.current.delete(currentTrack.id);
        if (audioRef.current) {
          audioRef.current.currentTime = 0;
          audioRef.current.play().then(() => setIsPlaying(true)).catch(() => undefined);
        }
        return;
      }

      if (manualQueue.length > 0) {
        const [next, ...rest] = manualQueue;
        setManualQueue(rest);
        playTrack(next, !fromEnded);
        return;
      }

      const recentIds = Array.from(
        new Set([currentTrack.id, ...playHistory.map((t) => t.id)])
      ).slice(0, 15);
      const activeSkipped = getActiveSkippedIds(sessionSkippedRef.current);

      if (shuffle && tracks.length > 1) {
        const pick = pickSmartShuffleTrack(tracks, currentTrack, recentIds, activeSkipped);
        if (pick) {
          playTrack(pick, !fromEnded);
          return;
        }
      }

      if (smartQueue.length > 0) {
        const nextIdx = smartQueue.findIndex(
          (t) => t.id !== currentTrack.id && !activeSkipped.has(t.id)
        );
        const chosenIdx = nextIdx >= 0 ? nextIdx : smartQueue.findIndex((t) => t.id !== currentTrack.id);
        if (chosenIdx >= 0) {
          const next = smartQueue[chosenIdx];
          const rest = smartQueue.filter((_, i) => i !== chosenIdx);
          setSmartQueue(rest);
          playTrack(next, !fromEnded);
          return;
        }
      }

      if (tracks.length > 0) {
        const fallback = pickFallbackNextTrack(tracks, currentTrack, recentIds, activeSkipped);
        if (fallback) {
          playTrack(fallback, !fromEnded);
          return;
        }
        if (repeat === 'off' && fromEnded) {
          setIsPlaying(false);
          return;
        }
        const idx = tracks.findIndex((t) => t.id === currentTrack.id);
        playTrack(tracks[(idx + 1) % tracks.length], !fromEnded);
      }
    },
    [addToast, currentTrack, manualQueue, playHistory, playTrack, repeat, shuffle, sleepTimerMode, smartQueue, tracks]
  );

  const handlePrev = useCallback(() => {
    if (audioRef.current && audioRef.current.currentTime > 3) {
      audioRef.current.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    if (playHistory.length > 0) {
      const [prev, ...rest] = playHistory;
      setPlayHistory(rest);
      playTrack(prev, false);
      return;
    }
    if (tracks.length > 0 && currentTrack) {
      const idx = tracks.findIndex((t) => t.id === currentTrack.id);
      const prevIdx = (idx - 1 + tracks.length) % tracks.length;
      playTrack(tracks[prevIdx], false);
    }
  }, [currentTrack, playHistory, playTrack, tracks]);

  // MediaSession API — lock screen and background controls
  useEffect(() => {
    if (!('mediaSession' in navigator) || !currentTrack) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: currentTrack.title,
      artist: currentTrack.artist,
      album: currentTrack.album || 'Dune Music',
      artwork: [
        { src: '/favicon.svg', sizes: '96x96', type: 'image/svg+xml' },
      ],
    });
    navigator.mediaSession.setActionHandler('play', () => {
      audioRef.current?.play().catch(() => undefined);
      setIsPlaying(true);
    });
    navigator.mediaSession.setActionHandler('pause', () => {
      audioRef.current?.pause();
      setIsPlaying(false);
    });
    navigator.mediaSession.setActionHandler('previoustrack', () => handlePrev());
    navigator.mediaSession.setActionHandler('nexttrack', () => handleNext(false));
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (audioRef.current && details.seekTime !== undefined) {
        audioRef.current.currentTime = details.seekTime;
        setCurrentTime(details.seekTime);
      }
    });
    navigator.mediaSession.setActionHandler('seekbackward', (details) => {
      if (audioRef.current) {
        audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - (details.seekOffset ?? 10));
      }
    });
    navigator.mediaSession.setActionHandler('seekforward', (details) => {
      if (audioRef.current) {
        audioRef.current.currentTime = Math.min(
          audioRef.current.duration || 0,
          audioRef.current.currentTime + (details.seekOffset ?? 10)
        );
      }
    });
    return () => {
      try {
        (['play','pause','previoustrack','nexttrack','seekto','seekbackward','seekforward'] as MediaSessionAction[]).forEach(
          (a) => navigator.mediaSession.setActionHandler(a, null)
        );
      } catch { /* unsupported action */ }
    };
  }, [currentTrack, handleNext, handlePrev]);

  // Keep MediaSession position state in sync
  useEffect(() => {
    if (!('mediaSession' in navigator) || !currentTrack) return;
    try {
      const dur = duration > 0 ? duration : currentTrack.durationSec || 0;
      if (dur > 0) {
        navigator.mediaSession.setPositionState({
          duration: dur,
          playbackRate: 1,
          position: Math.min(currentTime, dur),
        });
      }
    } catch { /* ignore */ }
  }, [currentTime, duration, currentTrack]);

  // MediaSession playback state
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState = isBuffering ? 'none' : isPlaying ? 'playing' : 'paused';
  }, [isPlaying, isBuffering]);

  // Auto-retry on network recovery
  useEffect(() => {
    if (!audioError) return;
    const onOnlineRetry = () => {
      if (currentTrack) { setAudioError(null); playTrack(currentTrack, false); }
    };
    window.addEventListener('online', onOnlineRetry);
    return () => window.removeEventListener('online', onOnlineRetry);
  }, [audioError, currentTrack, playTrack]);

  const handleToggleFavorite = useCallback(
    async (track: TrackDTO) => {
      const nextFav = !track.isFavorited;
      const delta = nextFav ? 1 : -1;

      const patchList = (list: TrackDTO[]) =>
        list.map((t) =>
          t.id === track.id
            ? { ...t, isFavorited: nextFav, favoriteCount: Math.max(0, t.favoriteCount + delta) }
            : t
        );

      setTracks(patchList);
      setTrending(patchList);
      setSmartQueue(patchList);
      setCurrentTrack((prev) =>
        prev && prev.id === track.id
          ? { ...prev, isFavorited: nextFav, favoriteCount: Math.max(0, prev.favoriteCount + delta) }
          : prev
      );

      try {
        await api.toggleFavorite(track.id);
        notifyOtherTabs();
        addToast(nextFav ? 'Favorited' : 'Removed', track.title, nextFav ? 'success' : 'info');
      } catch (err) {
        triggerLiveSync();
        addToast('Failed', (err as Error).message, 'error');
      }
    },
    [addToast, notifyOtherTabs, triggerLiveSync]
  );

  const handleLockGlobalNow = useCallback(async () => {
    try {
      const res = await api.lockScope('global');
      setGlobalLock(res.lock);
      notifyOtherTabs();
      if (res.lock.pauseOnLock && audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
        setIsPlaying(false);
      }
      addToast('Locked', undefined, 'info');
    } catch (err) {
      addToast('Lock failed', (err as Error).message, 'error');
    }
  }, [addToast, notifyOtherTabs]);

  useEffect(() => {
    if (!globalLock.enabled || !globalLock.unlocked || globalLock.autoLockMinutes <= 0) return;

    let timer = window.setTimeout(handleLockGlobalNow, globalLock.autoLockMinutes * 60_000);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(handleLockGlobalNow, globalLock.autoLockMinutes * 60_000);
    };

    window.addEventListener('pointerdown', reset);
    window.addEventListener('keydown', reset);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', reset);
      window.removeEventListener('keydown', reset);
    };
  }, [globalLock.enabled, globalLock.unlocked, globalLock.autoLockMinutes, handleLockGlobalNow]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (globalLock.enabled && !globalLock.unlocked) return;
      if (e.key === 'Escape') {
        setPlayerExpanded(false);
        setQueueOpen(false);
        setLockModalOpen(false);
        setFeedbackOpen(false);
        return;
      }
      if (uploadOpen || lockModalOpen || feedbackOpen) return;

      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        if (currentTrack) playTrack(currentTrack);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (e.shiftKey) handleNext(false);
        else if (audioRef.current) audioRef.current.currentTime = Math.min(duration, audioRef.current.currentTime + 5);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (e.shiftKey) handlePrev();
        else if (audioRef.current) audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - 5);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setVolume((v) => Math.min(1, Number((v + 0.08).toFixed(2))));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setVolume((v) => Math.max(0, Number((v - 0.08).toFixed(2))));
      } else if (e.key.toLowerCase() === 'm') {
        setMuted((m) => !m);
      } else if (e.key.toLowerCase() === 'l') {
        if (currentTrack) handleToggleFavorite(currentTrack);
      } else if (e.key.toLowerCase() === 'q') {
        setQueueOpen((o) => !o);
      } else if (e.key.toLowerCase() === 'f') {
        if (currentTrack) setPlayerExpanded((o) => !o);
      } else if (e.key === '/') {
        e.preventDefault();
        setActiveTab('discover');
        window.setTimeout(() => searchInputRef.current?.focus(), 60);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentTrack, duration, feedbackOpen, globalLock.enabled, globalLock.unlocked, handleNext, handlePrev, handleToggleFavorite, lockModalOpen, playTrack, uploadOpen]);

  const favoriteTracks = useMemo(() => tracks.filter((t) => t.isFavorited), [tracks]);

  const totalStorageBytes = useMemo(
    () => tracks.reduce((sum, t) => sum + (t.audioSize ?? 0), 0),
    [tracks]
  );

  // Trailing-debounced catalog sync: bulk uploads refresh the app once per burst, not once per file
  const uploadSyncTimer = useRef<number | null>(null);
  const scheduleUploadSync = useCallback(() => {
    if (uploadSyncTimer.current !== null) window.clearTimeout(uploadSyncTimer.current);
    uploadSyncTimer.current = window.setTimeout(() => {
      uploadSyncTimer.current = null;
      triggerLiveSync();
      notifyOtherTabs();
    }, 700);
  }, [triggerLiveSync, notifyOtherTabs]);

  const discoverCategories = useMemo(() => {
    const seen = new Set(CURATED_CATEGORIES.map((c) => c.toLowerCase()));
    const merged = [...CURATED_CATEGORIES];
    for (const g of genres) {
      const clean = g.trim();
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase());
        merged.push(clean);
      }
    }
    return merged;
  }, [genres]);

  const recentPlayedTracks = useMemo(() => {
    const list: TrackDTO[] = [];
    if (currentTrack) list.push(currentTrack);
    for (const t of playHistory) {
      if (list.length >= 4) break;
      if (!list.some((x) => x.id === t.id)) list.push(t);
    }
    return list;
  }, [currentTrack, playHistory]);

  const discoverTracks = useMemo(() => {
    // Keep latest uploaded tracks at the top by default
    const base = tracks.length > 0 ? tracks : trending;
    const g = selectedGenre.trim().toLowerCase();
    const q = searchQuery.trim().toLowerCase();

    const filtered = base.filter((t) => {
      if (g && g !== 'all') {
        const matchesCat =
          t.genre.toLowerCase() === g ||
          t.mood.toLowerCase() === g ||
          t.tags.some((tag) => tag.toLowerCase() === g || tag.toLowerCase().includes(g));
        if (!matchesCat) return false;
      }
      if (!q) return true;
      const haystack = `${t.title} ${t.artist} ${t.album} ${t.genre} ${t.mood} ${t.tags.join(' ')}`.toLowerCase();
      return haystack.includes(q);
    });

    if (!q) return filtered;

    // Multi-signal relevance ranking so exact/prefix title & artist matches surface first
    return [...filtered].sort((a, b) => {
      const rank = (t: TrackDTO) => {
        const title = t.title.toLowerCase();
        const artist = t.artist.toLowerCase();
        const genre = t.genre.toLowerCase();
        const mood = t.mood.toLowerCase();
        let pts = (t.score ?? 0) * 10;
        if (title === q) pts += 120;
        else if (title.startsWith(q)) pts += 80;
        else if (title.includes(q)) pts += 50;
        if (artist.startsWith(q)) pts += 45;
        else if (artist.includes(q)) pts += 30;
        if (genre === q || mood === q) pts += 25;
        if (t.tags.some((tag) => tag.toLowerCase().includes(q))) pts += 15;
        return pts;
      };
      return rank(b) - rank(a);
    });
  }, [trending, tracks, selectedGenre, searchQuery]);

  // Dynamic browser tab title for the active track
  useEffect(() => {
    if (currentTrack) {
      document.title = `${isPlaying ? '▶ ' : ''}${currentTrack.title} — Dune Music`;
    } else {
      document.title = 'Dune — Music';
    }
  }, [currentTrack, isPlaying]);

  // Preload next candidate (manual -> smart -> list fallback) for zero-gap transitions
  useEffect(() => {
    const idx = currentTrack ? discoverTracks.findIndex((t) => t.id === currentTrack.id) : -1;
    const listFallback = idx >= 0 && discoverTracks.length > 1 ? discoverTracks[(idx + 1) % discoverTracks.length] : null;
    const candidate = nextCandidate ?? listFallback;
    if (!preloadRef.current || !candidate) return;
    if (preloadRef.current.dataset.trackId !== candidate.id) {
      preloadRef.current.src = '';
      preloadRef.current.dataset.trackId = candidate.id;
      preloadRef.current.src = candidate.audioUrl;
      // Don't call .load() — setting src triggers preloading automatically
    }
  }, [nextCandidate, currentTrack, discoverTracks]);

  const handleQueueNext = useCallback(
    (track: TrackDTO) => {
      setManualQueue((prev) => [track, ...prev]);
      addToast('Queued', track.title, 'info');
    },
    [addToast]
  );

  const handleCreatePlaylist = async () => {
    const clean = newPlaylistName.trim();
    if (!clean) return;
    try {
      const res = await api.createPlaylist(clean);
      setPlaylists((prev) => [res.playlist, ...prev]);
      setNewPlaylistName('');
      notifyOtherTabs();
      addToast('Playlist created', clean, 'success');
    } catch (err) {
      addToast('Failed', (err as Error).message, 'error');
    }
  };

  const handleAddToPlaylist = useCallback(
    async (playlistId: string, trackId: string) => {
      try {
        await api.addTrackToPlaylist(playlistId, trackId);
        setPlaylists((prev) =>
          prev.map((p) =>
            p.id === playlistId && !p.trackIds.includes(trackId)
              ? { ...p, trackIds: [...p.trackIds, trackId] }
              : p
          )
        );
        notifyOtherTabs();
        addToast('Added to playlist', undefined, 'success');
      } catch (err) {
        addToast('Failed', (err as Error).message, 'error');
      }
    },
    [addToast, notifyOtherTabs]
  );

  return (
    <>
      <div className="dune-backdrop" />

      <audio
        ref={audioRef}
        preload="auto"
        onWaiting={() => setIsBuffering(true)}
        onCanPlay={() => setIsBuffering(false)}
        onPlaying={() => {
          setIsBuffering(false);
          setIsPlaying(true);
          if (currentTrack) savePlaybackState(currentTrack.id, audioRef.current?.currentTime ?? currentTime, true);
        }}
        onPause={() => {
          setIsPlaying(false);
          if (currentTrack) savePlaybackState(currentTrack.id, audioRef.current?.currentTime ?? currentTime, false);
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (pendingRestoreSeekRef.current !== null) {
            const target = Number.isFinite(d) && d > 0
              ? Math.min(pendingRestoreSeekRef.current, Math.max(0, d - 0.25))
              : pendingRestoreSeekRef.current;
            pendingRestoreSeekRef.current = null;
            if (target > 0) {
              e.currentTarget.currentTime = target;
              setCurrentTime(target);
            }
          }
          if (Number.isFinite(d) && d > 0) {
            setDuration(d);
            if (currentTrack && currentTrack.durationSec <= 0) {
              const patchDur = (list: TrackDTO[]) =>
                list.map((t) => (t.id === currentTrack.id ? { ...t, durationSec: d } : t));
              setTracks(patchDur);
              setTrending(patchDur);
              setCurrentTrack((prev) => (prev && prev.id === currentTrack.id ? { ...prev, durationSec: d } : prev));
              // Persist the measured duration to D1 once per track so catalogs stay accurate
              if (!durationSyncedRef.current.has(currentTrack.id)) {
                durationSyncedRef.current.add(currentTrack.id);
                api
                  .recordPlayEvent({
                    trackId: currentTrack.id,
                    eventType: 'progress',
                    listenedSec: 0,
                    durationSec: d,
                  })
                  .catch(() => undefined);
              }
            }
          }
        }}
        onTimeUpdate={(e) => {
          const cur = e.currentTarget.currentTime;
          const dur = e.currentTarget.duration || duration;
          // Throttle: only schedule a state update if none is already pending this frame
          if (timeUpdateRafRef.current) return;
          timeUpdateRafRef.current = window.requestAnimationFrame(() => {
            timeUpdateRafRef.current = 0;
            const snapped = Math.round(cur * 10) / 10; // 0.1s precision — no visual difference
            if (Math.abs(snapped - lastTimeUpdateRef.current) >= 0.1) {
              lastTimeUpdateRef.current = snapped;
              setCurrentTime(cur);
            }
            if (currentTrack && Math.abs(cur - lastSavedPlaybackTimeRef.current) >= 1) {
              lastSavedPlaybackTimeRef.current = cur;
              savePlaybackState(currentTrack.id, cur, !audioRef.current?.paused);
            }
            if (currentTrack && dur > 3 && cur / dur >= 0.6 && !progressReportedRef.current.has(currentTrack.id)) {
              progressReportedRef.current.add(currentTrack.id);
              api
                .recordPlayEvent({
                  trackId: currentTrack.id,
                  eventType: 'progress',
                  listenedSec: cur,
                  durationSec: dur,
                })
                .catch(() => undefined);
            }
          });
        }}
        onEnded={() => {
          if (currentTrack) {
            api
              .recordPlayEvent({
                trackId: currentTrack.id,
                eventType: 'complete',
                listenedSec: duration,
                durationSec: duration,
              })
              .then(notifyOtherTabs)
              .catch(() => undefined);
          }
          handleNext(true);
        }}
        onError={(e) => {
          const mediaErr = e.currentTarget.error;
          // MEDIA_ERR_NETWORK (2) = transient — auto-retry once after 1.5s
          if (mediaErr?.code === 2) {
            window.setTimeout(() => {
              const a = audioRef.current;
              if (a && a.src) a.load();
            }, 1500);
            return;
          }
          setIsBuffering(false);
          setIsPlaying(false);
          setAudioError('Stream interrupted — tap retry');
        }}
      />
      <audio ref={preloadRef} preload="auto" style={{ display: 'none' }} />

      <div className="app-shell">
        <aside className="sidebar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '4px 6px' }}>
            <DuneLogo size={36} />
            <div className="sidebar-label">
              <div
                className="font-display"
                style={{ fontWeight: 800, fontSize: '1.16rem', lineHeight: 1.05, letterSpacing: '-0.035em' }}
              >
                {appSettings.appName}
              </div>
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: '0.67rem',
                  color: 'var(--text-muted)',
                  letterSpacing: '0.06em',
                  marginTop: 2,
                }}
              >
                <span className="live-dot" />
                <span>LIVE</span>
              </div>
            </div>
          </div>

          <nav style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {(
              [
                { id: 'discover', label: 'Discover', icon: Compass },
                { id: 'favorites', label: 'Favorites', icon: Heart, badge: favoriteTracks.length },
                { id: 'playlists', label: 'Playlists', icon: ListMusic, badge: playlists.length },
                { id: 'dashboard', label: 'Studio', icon: Shield, locked: dashboardLock.enabled && !dashboardLock.unlocked },
              ] as Array<{ id: ViewTab; label: string; icon: typeof Compass; badge?: number; locked?: boolean }>
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item ${activeTab === item.id ? 'active' : ''}`}
                  onClick={() => setActiveTab(item.id)}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                    <Icon size={18} />
                    <span className="sidebar-label">{item.label}</span>
                  </span>
                  {item.locked ? (
                    <Lock size={13} className="sidebar-label" style={{ color: 'var(--accent-primary)' }} />
                  ) : item.badge !== undefined && item.badge > 0 ? (
                    <span className="sidebar-label tabular" style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              if (!appSettings.uploadsEnabled && dashboardLock.enabled && !dashboardLock.unlocked) {
                addToast('Uploads paused', 'Admin paused public uploads.', 'info');
                return;
              }
              setUploadOpen(true);
            }}
            style={{ width: '100%' }}
          >
            <Upload size={15} />
            <span className="sidebar-label">Upload</span>
          </button>
        </aside>

        <main className="main-area">
          <header className="top-header">
            <button
              type="button"
              className="header-brand-mobile"
              onClick={() => setActiveTab('discover')}
              aria-label={appSettings.appName}
              style={{ border: 'none', cursor: 'pointer' }}
            >
              <DuneLogo size={34} />
            </button>

            <div className="search-pill">
              <Search
                size={15}
                style={{
                  position: 'absolute',
                  left: 13,
                  color: 'var(--text-muted)',
                  pointerEvents: 'none',
                }}
              />
              <input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (activeTab !== 'discover' && e.target.value.trim()) setActiveTab('discover');
                }}
                placeholder="Search..."
                className="search-pill-input"
              />
              {searchQuery ? (
                <button
                  type="button"
                  className="btn-icon"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  style={{ position: 'absolute', right: 6, width: 26, height: 26 }}
                >
                  <X size={14} />
                </button>
              ) : (
                <kbd className="search-kbd hide-on-mobile">/</kbd>
              )}
            </div>

            <div className="header-actions-pill">
              <button
                type="button"
                className="header-action-btn is-primary"
                onClick={() => {
                  if (!appSettings.uploadsEnabled && dashboardLock.enabled && !dashboardLock.unlocked) {
                    addToast('Uploads paused', 'Admin paused public uploads.', 'info');
                    return;
                  }
                  setUploadOpen(true);
                }}
                aria-label="Upload audio"
              >
                <Upload size={15} />
                <span className="hide-on-mobile">Upload</span>
              </button>

              <button
                type="button"
                className="header-action-btn"
                onClick={() => {
                  if (dashboardLock.enabled && !dashboardLock.unlocked) {
                    handleLockGlobalNow();
                  } else {
                    setLockModalOpen(true);
                  }
                }}
                title={dashboardLock.enabled && !dashboardLock.unlocked ? 'Lock App Now' : 'Global Lock Settings'}
                aria-label="Global Lock"
                style={{ color: globalLock.enabled ? 'var(--accent-primary)' : undefined }}
              >
                <Lock size={15} />
                <span className="hide-on-mobile">
                  {dashboardLock.enabled && !dashboardLock.unlocked
                    ? 'Lock App'
                    : globalLock.enabled
                      ? 'Locked'
                      : 'Lock'}
                </span>
              </button>

              <button
                type="button"
                className="header-action-btn"
                onClick={() => setFeedbackOpen(true)}
                title="Share Feedback"
                aria-label="Share Feedback"
              >
                <MessageSquare size={15} />
                <span className="hide-on-mobile">Feedback</span>
              </button>

              <button
                type="button"
                className="header-action-btn"
                style={{ width: 34, padding: 0 }}
                onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
                aria-label="Toggle theme"
              >
                {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
              </button>
            </div>
          </header>

          {!online && (
            <div
              style={{
                background: 'var(--danger)',
                color: '#fff',
                padding: '7px 18px',
                fontSize: '0.82rem',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <WifiOff size={15} /> Offline
            </div>
          )}

          <div className="content-container">
            <R2StorageBanner totalStorageBytes={totalStorageBytes} r2Ops={r2Ops} />
            {loading ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <div key={n} className="skeleton-pulse" style={{ height: 58 }} />
                ))}
              </div>
            ) : activeTab === 'discover' ? (
              <div className="animate-enter" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <GenreSlider
                  categories={discoverCategories}
                  selected={selectedGenre}
                  onSelect={setSelectedGenre}
                />

                {!searchQuery.trim() && recentPlayedTracks.length > 0 && (
                  <RecentPlayedCds
                    tracks={recentPlayedTracks}
                    currentTrackId={currentTrack?.id ?? null}
                    isPlaying={isPlaying}
                    onPlay={(t) => playTrack(t)}
                  />
                )}

                <section>
                  <div className="trending-header" style={{ marginBottom: 14 }}>
                    <h1 className="trending-title-gradient">
                      {searchQuery.trim()
                        ? selectedGenre !== 'All'
                          ? `${selectedGenre}`
                          : 'Search Results'
                        : selectedGenre === 'All'
                          ? 'Trending'
                          : selectedGenre}
                    </h1>
                    {discoverTracks[0] ? (
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ padding: '8px 16px', fontSize: '0.82rem' }}
                        onClick={() => playTrack(discoverTracks[0])}
                      >
                        <Play size={14} /> Play Top
                      </button>
                    ) : selectedGenre !== 'All' || searchQuery.trim() ? (
                      <button
                        type="button"
                        className="btn btn-glass"
                        style={{ padding: '7px 14px', fontSize: '0.8rem' }}
                        onClick={() => {
                          setSelectedGenre('All');
                          setSearchQuery('');
                        }}
                      >
                        Show All
                      </button>
                    ) : null}
                  </div>

                  {discoverTracks.length === 0 ? (
                    <div className="glass-panel" style={{ borderRadius: 20, padding: 32, textAlign: 'center' }}>
                      <div style={{ fontWeight: 600, marginBottom: 10 }}>
                        {searchQuery.trim()
                          ? 'No matching tracks'
                          : `No ${selectedGenre} tracks yet`}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-glass"
                          onClick={() => {
                            setSelectedGenre('All');
                            setSearchQuery('');
                          }}
                        >
                          All Categories
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => {
                            if (!appSettings.uploadsEnabled && dashboardLock.enabled && !dashboardLock.unlocked) {
                              addToast('Uploads paused', 'Admin paused public uploads.', 'info');
                              return;
                            }
                            setUploadOpen(true);
                          }}
                        >
                          <Upload size={14} /> Upload {selectedGenre !== 'All' ? selectedGenre : 'Track'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <TrackList
                      tracks={discoverTracks}
                      currentTrackId={currentTrack?.id ?? null}
                      isPlaying={isPlaying}
                      analyser={analyser}
                      playlists={playlists}
                      onPlay={(t) => playTrack(t)}
                      onToggleFavorite={handleToggleFavorite}
                      onQueueNext={handleQueueNext}
                      onAddToPlaylist={handleAddToPlaylist}
                      onDownload={handleDownloadTrack}
                      downloadingIds={downloadingIds}
                      downloadedUrls={downloadedUrls}
                    />
                  )}
                </section>
              </div>
            ) : activeTab === 'favorites' ? (
              <div className="animate-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <h1 className="font-display" style={{ margin: 0, fontSize: '1.45rem' }}>
                    Favorites
                  </h1>
                  {favoriteTracks.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ padding: '7px 14px', fontSize: '0.8rem' }}
                      onClick={() => {
                        const [first, ...rest] = favoriteTracks;
                        setManualQueue(rest);
                        playTrack(first);
                      }}
                    >
                      <Play size={14} /> Play All
                    </button>
                  )}
                </div>

                {favoriteTracks.length === 0 ? (
                  <div className="glass-panel" style={{ borderRadius: 20, padding: 34, textAlign: 'center' }}>
                    <Heart size={26} style={{ color: 'var(--accent-primary)', marginBottom: 8 }} />
                    <div style={{ fontWeight: 600, marginBottom: 10 }}>No favorites yet</div>
                    <button className="btn btn-primary" onClick={() => setActiveTab('discover')}>
                      Browse Tracks
                    </button>
                  </div>
                ) : (
                  <TrackList
                    tracks={favoriteTracks}
                    currentTrackId={currentTrack?.id ?? null}
                    isPlaying={isPlaying}
                    analyser={analyser}
                    playlists={playlists}
                    onPlay={(tr) => playTrack(tr)}
                    onToggleFavorite={handleToggleFavorite}
                    onQueueNext={handleQueueNext}
                    onAddToPlaylist={handleAddToPlaylist}
                    onDownload={handleDownloadTrack}
                    downloadingIds={downloadingIds}
                    downloadedUrls={downloadedUrls}
                  />
                )}
              </div>
            ) : activeTab === 'playlists' ? (
              <div className="animate-enter" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <h1 className="font-display" style={{ margin: 0, fontSize: '1.45rem' }}>
                    Playlists
                  </h1>
                  <div style={{ display: 'flex', gap: 8, width: 'min(340px, 100%)' }}>
                    <input
                      className="input-dune"
                      value={newPlaylistName}
                      onChange={(e) => setNewPlaylistName(e.target.value)}
                      placeholder="New playlist..."
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleCreatePlaylist();
                      }}
                    />
                    <button type="button" className="btn btn-primary" onClick={handleCreatePlaylist}>
                      <Plus size={15} /> Add
                    </button>
                  </div>
                </div>

                {playlists.length === 0 ? (
                  <div className="glass-panel" style={{ borderRadius: 20, padding: 32, textAlign: 'center' }}>
                    <div style={{ color: 'var(--text-secondary)' }}>No playlists yet</div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                    {playlists.map((pl) => {
                      const plTracks = pl.trackIds
                        .map((id) => tracks.find((t) => t.id === id))
                        .filter((t): t is TrackDTO => Boolean(t));
                      return (
                        <div key={pl.id} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                              <h3 className="font-display" style={{ margin: 0, fontSize: '1.15rem' }}>
                                {pl.name}
                              </h3>
                              <span className="tabular" style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                                {plTracks.length}
                              </span>
                            </div>
                            <div style={{ display: 'flex', gap: 6 }}>
                              {plTracks.length > 0 && (
                                <button
                                  className="btn btn-primary"
                                  style={{ padding: '6px 12px', fontSize: '0.78rem' }}
                                  onClick={() => {
                                    const [first, ...rest] = plTracks;
                                    setManualQueue(rest);
                                    playTrack(first);
                                  }}
                                >
                                  <Play size={13} /> Play
                                </button>
                              )}
                              <button
                                className="btn-icon"
                                onClick={async () => {
                                  try {
                                    await api.deletePlaylist(pl.id);
                                    setPlaylists((prev) => prev.filter((p) => p.id !== pl.id));
                                    notifyOtherTabs();
                                    addToast('Playlist deleted', pl.name, 'info');
                                  } catch (err) {
                                    addToast('Delete failed', (err as Error).message, 'error');
                                  }
                                }}
                                aria-label={`Delete playlist ${pl.name}`}
                              >
                                <Trash2 size={15} />
                              </button>
                            </div>
                          </div>

                          {plTracks.length > 0 && (
                            <TrackList
                              tracks={plTracks}
                              currentTrackId={currentTrack?.id ?? null}
                              isPlaying={isPlaying}
                              analyser={analyser}
                              onPlay={(tr) => playTrack(tr)}
                              onToggleFavorite={handleToggleFavorite}
                              onQueueNext={handleQueueNext}
                              onDownload={handleDownloadTrack}
                              downloadingIds={downloadingIds}
                              downloadedUrls={downloadedUrls}
                              extraAction={(t) => ({
                                label: 'Remove',
                                onClick: async () => {
                                  await api.removeTrackFromPlaylist(pl.id, t.id);
                                  setPlaylists((prev) =>
                                    prev.map((p) =>
                                      p.id === pl.id
                                        ? { ...p, trackIds: p.trackIds.filter((id) => id !== t.id) }
                                        : p
                                    )
                                  );
                                  notifyOtherTabs();
                                },
                              })}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <Suspense
                fallback={
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {[1, 2, 3].map((n) => (
                      <div key={n} className="skeleton-pulse" style={{ height: 72, borderRadius: 16 }} />
                    ))}
                  </div>
                }
              >
                <DashboardView
                  dashboardLock={dashboardLock}
                  globalLock={globalLock}
                  appSettings={appSettings}
                  currentTrackId={currentTrack?.id ?? null}
                  isPlaying={isPlaying}
                  realtimeTick={realtimeTick}
                  onLockChange={(scope, next) => {
                    if (scope === 'dashboard') setDashboardLock(next);
                    else setGlobalLock(next);
                    notifyOtherTabs();
                  }}
                  onAppSettingsChange={(next) => {
                    setAppSettings(next);
                    document.title = `${next.appName} — Music`;
                  }}
                  onPlayTrack={(tr) => playTrack(tr)}
                  onOpenUpload={() => setUploadOpen(true)}
                  onCatalogMutated={() => {
                    triggerLiveSync();
                    notifyOtherTabs();
                  }}
                  onToast={addToast}
                />
              </Suspense>
            )}
          </div>
        </main>
      </div>

      {/* Floating Glass Mobile Bottom Dock */}
      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        {(() => {
          const tabs: Array<{ id: ViewTab; label: string; icon: typeof Compass; dot?: boolean }> = [
            { id: 'discover', label: 'Discover', icon: Compass },
            { id: 'favorites', label: 'Likes', icon: Heart, dot: favoriteTracks.length > 0 },
            { id: 'playlists', label: 'Lists', icon: ListMusic },
            {
              id: 'dashboard',
              label: 'Studio',
              icon: Shield,
              dot: dashboardLock.enabled && !dashboardLock.unlocked,
            },
          ];
          const activeIdx = Math.max(0, tabs.findIndex((t) => t.id === activeTab));
          return (
            <div className="mobile-nav-track" style={{ '--active-idx': activeIdx } as CSSProperties}>
              <div className="mobile-nav-indicator" aria-hidden="true" />
              {tabs.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`mobile-nav-btn ${active ? 'active' : ''}`}
                    onClick={() => setActiveTab(item.id)}
                  >
                    <Icon size={18} strokeWidth={active ? 2.3 : 1.9} />
                    <span>{item.label}</span>
                    {item.dot && !active && <span className="mobile-nav-dot" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          );
        })()}
      </nav>

      {/* Persistent Minimal Player + Expandable Live Wave View */}
      <PlayerBar
        track={currentTrack}
        isPlaying={isPlaying}
        isBuffering={isBuffering}
        audioError={audioError}
        analyser={analyser}
        currentTime={currentTime}
        duration={duration}
        volume={volume}
        muted={muted}
        shuffle={shuffle}
        repeat={repeat}
        expanded={playerExpanded}
        onTogglePlay={() => currentTrack && playTrack(currentTrack)}
        onSeek={(time) => {
          if (audioRef.current) {
            audioRef.current.currentTime = time;
            setCurrentTime(time);
            if (currentTrack) savePlaybackState(currentTrack.id, time, !audioRef.current.paused);
          }
        }}
        onPrev={handlePrev}
        onNext={() => handleNext(false)}
        onToggleShuffle={() => {
          const next = !shuffle;
          setShuffle(next);
          if (currentTrack) {
            const recentIds = Array.from(
              new Set([currentTrack.id, ...playHistory.map((t) => t.id)])
            ).slice(0, 15);
            refreshSmartQueue(currentTrack.id, recentIds, next ? 'shuffle' : 'smart');
          }
        }}
        onCycleRepeat={() =>
          setRepeat((r) => (r === 'off' ? 'queue' : r === 'queue' ? 'one' : 'off'))
        }
        onVolumeChange={(val) => {
          setVolume(val);
          if (val > 0 && muted) setMuted(false);
        }}
        onToggleMute={() => setMuted((m) => !m)}
        onToggleFavorite={handleToggleFavorite}
        onToggleQueue={() => setQueueOpen((o) => !o)}
        onToggleExpanded={setPlayerExpanded}
        onRetryAudio={() => currentTrack && playTrack(currentTrack, false)}
        onPlayTrack={(t) => playTrack(t)}
        recentTracks={[
          ...(currentTrack ? [currentTrack] : []),
          ...playHistory.filter((t) => t.id !== currentTrack?.id).slice(0, 3),
        ]}
        onDownload={handleDownloadTrack}
        isDownloading={currentTrack ? downloadingIds.has(currentTrack.id) : false}
        isDownloaded={currentTrack ? downloadedUrls.has(currentTrack.audioUrl) : false}
        sleepTimerMode={sleepTimerMode}
        sleepTimerRemainingMin={sleepTimerRemainingMin}
        onSetSleepTimer={handleSetSleepTimer}
      />

      {queueOpen && (
        <Suspense fallback={null}>
          <QueueDrawer
            open={queueOpen}
            currentTrack={currentTrack}
            isPlaying={isPlaying}
            analyser={analyser}
            queue={manualQueue}
            smartQueue={smartQueue}
            loadingSmart={loadingSmart}
            shuffle={shuffle}
            onClose={() => setQueueOpen(false)}
            onPlayTrack={(t) => playTrack(t)}
            onRemoveFromQueue={(idx) => setManualQueue((prev) => prev.filter((_, i) => i !== idx))}
            onClearQueue={() => setManualQueue([])}
            onRefreshSmart={() => {
              if (currentTrack) {
                const recentIds = Array.from(
                  new Set([currentTrack.id, ...playHistory.map((t) => t.id)])
                ).slice(0, 15);
                refreshSmartQueue(currentTrack.id, recentIds);
              }
            }}
          />
        </Suspense>
      )}

      {uploadOpen && (
        <Suspense fallback={null}>
          <UploadModal
            defaultGenre={selectedGenre !== 'All' ? selectedGenre : undefined}
            onClose={() => setUploadOpen(false)}
            onUploaded={(newTrack, autoPlay) => {
              setTracks((prev) => [newTrack, ...prev.filter((t) => t.id !== newTrack.id)]);
              setTrending((prev) => [newTrack, ...prev.filter((t) => t.id !== newTrack.id)]);
              setGenres((prev) => (prev.includes(newTrack.genre) ? prev : [...prev, newTrack.genre]));
              scheduleUploadSync();
              if (autoPlay !== false) playTrack(newTrack, false);
            }}
            onToast={addToast}
          />
        </Suspense>
      )}

      {feedbackOpen && (
        <Suspense fallback={null}>
          <FeedbackModal
            context={activeTab === 'discover' && selectedGenre !== 'All' ? `discover:${selectedGenre}` : activeTab}
            onClose={() => setFeedbackOpen(false)}
            onSubmitted={() => {
              triggerLiveSync();
              notifyOtherTabs();
            }}
            onToast={addToast}
          />
        </Suspense>
      )}

      {lockModalOpen && (
        <GlobalLockSettingsModal
          lock={globalLock}
          onClose={() => setLockModalOpen(false)}
          onUpdated={(next) => {
            setGlobalLock(next);
            notifyOtherTabs();
          }}
          onLockNow={handleLockGlobalNow}
          onToast={addToast}
        />
      )}

      {!loading && globalLock.enabled && !globalLock.unlocked && (
        <GlobalLockOverlay
          lock={globalLock}
          isPlaying={isPlaying}
          onUnlocked={(next) => {
            setGlobalLock(next);
            addToast('Unlocked', undefined, 'success');
            triggerLiveSync();
            notifyOtherTabs();
          }}
        />
      )}

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))}
        onExpire={(id) => setToasts((p) => p.filter((t) => t.id !== id))}
      />
    </>
  );
}
