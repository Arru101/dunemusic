import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import {
  Activity,
  BarChart3,
  Check,
  Edit3,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Lock,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Shield,
  Sliders,
  Sparkles,
  Star,
  Trash2,
  TrendingUp,
  Unlock,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {
  AlgorithmConfig,
  AppSettings,
  DashboardAnalytics,
  FeedbackDTO,
  FeedbackStatus,
  LockPublicState,
  TrackDTO,
} from '../../shared/types';
import { api } from '../lib/api';
import { formatBytes, formatDuration, formatRelativeTime } from '../lib/format';

type DashSection = 'all' | 'security' | 'catalog' | 'algorithm' | 'feedback' | 'activity';

const DEFAULT_ALGO: AlgorithmConfig = {
  velocityWeight: 0.42,
  completionWeight: 0.28,
  favoriteWeight: 0.2,
  freshnessWeight: 0.3,
  similarityGenreWeight: 0.35,
  similarityMoodWeight: 0.3,
  similarityArtistWeight: 0.2,
  similarityBpmWeight: 0.15,
};

interface DashboardViewProps {
  dashboardLock: LockPublicState;
  globalLock: LockPublicState;
  appSettings: AppSettings;
  currentTrackId: string | null;
  isPlaying: boolean;
  realtimeTick?: number;
  onLockChange: (scope: 'dashboard' | 'global', next: LockPublicState) => void;
  onAppSettingsChange: (next: AppSettings) => void;
  onPlayTrack: (track: TrackDTO) => void;
  onOpenUpload: () => void;
  onCatalogMutated: () => void;
  onToast: (title: string, message?: string, tone?: 'success' | 'error' | 'info') => void;
}

export function DashboardView({
  dashboardLock,
  globalLock,
  appSettings,
  currentTrackId,
  isPlaying,
  realtimeTick = 0,
  onLockChange,
  onAppSettingsChange,
  onPlayTrack,
  onOpenUpload,
  onCatalogMutated,
  onToast,
}: DashboardViewProps) {
  const [section, setSection] = useState<DashSection>('all');
  const [passcode, setPasscode] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [unlockError, setUnlockError] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [cooldownLeft, setCooldownLeft] = useState(0);

  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [analytics, setAnalytics] = useState<DashboardAnalytics | null>(null);
  const [allTracks, setAllTracks] = useState<TrackDTO[]>([]);
  const [algoDraft, setAlgoDraft] = useState<AlgorithmConfig | null>(null);
  const [savingAlgo, setSavingAlgo] = useState(false);
  const [cleaningDb, setCleaningDb] = useState(false);
  const algoInitializedRef = useRef(false);
  // Debounce algo saves so rapid slider drags don't hammer the API
  const algoSaveTimerRef = useRef<number | null>(null);

  // Dashboard Lock config
  const [newDashPass, setNewDashPass] = useState('');
  const [showNewDashPass, setShowNewDashPass] = useState(false);
  const [dashEnabled, setDashEnabled] = useState(dashboardLock.enabled);

  // Global Lock config controlled from Dashboard
  const [globalEnabled, setGlobalEnabled] = useState(globalLock.enabled);
  const [newGlobalPass, setNewGlobalPass] = useState('');
  const [showNewGlobalPass, setShowNewGlobalPass] = useState(false);
  const [globalAutoLock, setGlobalAutoLock] = useState(globalLock.autoLockMinutes);
  const [globalPauseOnLock, setGlobalPauseOnLock] = useState(globalLock.pauseOnLock);

  // WebApp Settings controlled from Dashboard
  const [uploadsEnabled, setUploadsEnabled] = useState(appSettings.uploadsEnabled);
  const [appNameDraft, setAppNameDraft] = useState(appSettings.appName);

  // Catalog Manager filters & inline editing
  const [catalogSearch, setCatalogSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'hidden'>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editArtist, setEditArtist] = useState('');
  const [editAlbum, setEditAlbum] = useState('');
  const [editGenre, setEditGenre] = useState('');
  const [editMood, setEditMood] = useState('');
  const [editBpm, setEditBpm] = useState('');
  const [editTags, setEditTags] = useState('');
  const [feedbackFilter, setFeedbackFilter] = useState<'all' | FeedbackStatus>('all');

  useEffect(() => {
    setDashEnabled(dashboardLock.enabled);
  }, [dashboardLock.enabled]);

  useEffect(() => {
    setGlobalEnabled(globalLock.enabled);
    setGlobalAutoLock(globalLock.autoLockMinutes);
    setGlobalPauseOnLock(globalLock.pauseOnLock);
  }, [globalLock.enabled, globalLock.autoLockMinutes, globalLock.pauseOnLock]);

  useEffect(() => {
    setUploadsEnabled(appSettings.uploadsEnabled);
    setAppNameDraft(appSettings.appName);
  }, [appSettings.uploadsEnabled, appSettings.appName]);

  useEffect(() => {
    const update = () => {
      if (dashboardLock.lockedUntil > Date.now()) {
        setCooldownLeft(Math.ceil((dashboardLock.lockedUntil - Date.now()) / 1000));
      } else {
        setCooldownLeft(0);
      }
    };
    update();
    const t = window.setInterval(update, 500);
    return () => window.clearInterval(t);
  }, [dashboardLock.lockedUntil]);

  const loadAnalytics = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);

      try {
        const [data, settingsRes] = await Promise.all([
          api.getDashboardAnalytics(),
          api.getAppSettingsAdmin().catch(() => null),
        ]);
        setAnalytics(data.analytics);
        setAllTracks(data.allTracks);
        if (!algoInitializedRef.current) {
          setAlgoDraft(data.analytics.algorithm);
          algoInitializedRef.current = true;
        }
        if (settingsRes?.appSettings && !silent) {
          setUploadsEnabled(settingsRes.appSettings.uploadsEnabled);
          setAppNameDraft(settingsRes.appSettings.appName);
          onAppSettingsChange(settingsRes.appSettings);
        }
      } catch (err) {
        const e = err as Error & { code?: string };
        if (e.code !== 'DASHBOARD_LOCKED' && !silent) {
          onToast('Failed to load analytics', e.message, 'error');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onAppSettingsChange, onToast]
  );

  const hasAnalyticsRef = useRef(false);
  useEffect(() => {
    hasAnalyticsRef.current = analytics !== null;
  }, [analytics]);

  // Throttle: only re-fetch on actual unlock event or manual refresh.
  // Suppress the every-5s realtimeTick re-fetch — analytics is expensive.
  const lastFetchTickRef = useRef(-1);
  useEffect(() => {
    if (!dashboardLock.enabled || dashboardLock.unlocked) {
      const isFirstLoad = lastFetchTickRef.current === -1;
      const isUnlock = !dashboardLock.enabled || (dashboardLock.unlocked && lastFetchTickRef.current === -1);
      const tickDelta = realtimeTick - Math.max(0, lastFetchTickRef.current);
      // Fetch on first load, unlock, or every ~30s (6 ticks × 5s)
      if (isFirstLoad || isUnlock || tickDelta >= 6) {
        lastFetchTickRef.current = realtimeTick;
        loadAnalytics(hasAnalyticsRef.current);
      }
    } else {
      lastFetchTickRef.current = -1; // reset on lock so next unlock fetches fresh
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dashboardLock.enabled, dashboardLock.unlocked, realtimeTick, loadAnalytics]);

  const handleUnlock = async (e: FormEvent) => {
    e.preventDefault();
    if (!passcode.trim() || cooldownLeft > 0) return;
    setUnlockBusy(true);
    setUnlockError('');
    try {
      const res = await api.unlockScope('dashboard', passcode.trim());
      setPasscode('');
      algoInitializedRef.current = false;
      onLockChange('dashboard', res.lock);
      onToast('Studio unlocked', undefined, 'success');
    } catch (err) {
      const e2 = err as Error & { retryAfterSec?: number };
      setUnlockError(e2.message);
      if (e2.retryAfterSec) setCooldownLeft(e2.retryAfterSec);
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleLockNow = async () => {
    try {
      const res = await api.lockScope('dashboard');
      onLockChange('dashboard', res.lock);
      setAnalytics(null);
      algoInitializedRef.current = false;
      onToast('Studio locked', undefined, 'info');
    } catch (err) {
      onToast('Lock failed', (err as Error).message, 'error');
    }
  };

  const handleSaveGlobalFromDashboard = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.configureLock('global', {
        enabled: globalEnabled,
        newPasscode: newGlobalPass.trim() || undefined,
        autoLockMinutes: globalAutoLock,
        pauseOnLock: globalPauseOnLock,
      });
      onLockChange('global', res.lock);
      setNewGlobalPass('');
      onToast('Global Lock updated', globalEnabled ? 'Active for all users.' : 'Disabled.', 'success');
      onCatalogMutated();
      loadAnalytics(true);
    } catch (err) {
      onToast('Global Lock update failed', (err as Error).message, 'error');
    }
  };

  const handleLockAllUsers = async () => {
    try {
      const res = await api.lockAllUsersGlobal();
      onLockChange('global', res.lock);
      onToast('All users locked', 'All active user sessions revoked.', 'info');
      onCatalogMutated();
    } catch (err) {
      onToast('Lock all failed', (err as Error).message, 'error');
    }
  };

  const handleSaveWebAppSettings = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.updateAppSettingsAdmin({
        uploadsEnabled,
        appName: appNameDraft.trim() || 'Dune',
      });
      onAppSettingsChange(res.appSettings);
      onToast('WebApp settings saved', undefined, 'success');
      onCatalogMutated();
    } catch (err) {
      onToast('Save failed', (err as Error).message, 'error');
    }
  };

  const handleSaveAlgo = async () => {
    if (!algoDraft) return;
    setSavingAlgo(true);
    try {
      const res = await api.updateAlgorithm(algoDraft);
      setAlgoDraft(res.algorithm);
      onToast('Algorithm weights saved', undefined, 'success');
      onCatalogMutated();
      loadAnalytics(true);
    } catch (err) {
      onToast('Failed to update algorithm', (err as Error).message, 'error');
    } finally {
      setSavingAlgo(false);
    }
  };

  const handleSaveTrackEdit = async (id: string) => {
    try {
      const bpmVal = editBpm.trim() ? Number(editBpm.trim()) : null;
      const tagsArr = editTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await api.updateTrackAdmin(id, {
        title: editTitle.trim(),
        artist: editArtist.trim(),
        album: editAlbum.trim(),
        genre: editGenre.trim(),
        mood: editMood.trim(),
        bpm: bpmVal,
        tags: tagsArr,
      });
      if (res.track) {
        setAllTracks((prev) => prev.map((t) => (t.id === id ? res.track! : t)));
      }
      setEditingId(null);
      onToast('Track updated', undefined, 'success');
      onCatalogMutated();
    } catch (err) {
      onToast('Update failed', (err as Error).message, 'error');
    }
  };

  const handleToggleTrackStatus = async (track: TrackDTO) => {
    const nextStatus = track.status === 'published' ? 'hidden' : 'published';
    try {
      await api.updateTrackAdmin(track.id, { status: nextStatus });
      setAllTracks((prev) => prev.map((t) => (t.id === track.id ? { ...t, status: nextStatus } : t)));
      onToast('Visibility updated', `${track.title} (${nextStatus})`, 'success');
      onCatalogMutated();
    } catch (err) {
      onToast('Could not update track', (err as Error).message, 'error');
    }
  };

  const handleDeleteTrack = async (track: TrackDTO) => {
    try {
      await api.deleteTrackAdmin(track.id);
      setAllTracks((prev) => prev.filter((t) => t.id !== track.id));
      setConfirmDeleteId(null);
      onToast('Track deleted', track.title, 'info');
      onCatalogMutated();
      loadAnalytics(true);
    } catch (err) {
      onToast('Delete failed', (err as Error).message, 'error');
    }
  };

  const handleSaveDashSecurity = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.configureLock('dashboard', {
        enabled: dashEnabled,
        newPasscode: newDashPass.trim() || undefined,
      });
      onLockChange('dashboard', res.lock);
      setNewDashPass('');
      onToast('Studio password updated', undefined, 'success');
    } catch (err) {
      onToast('Update failed', (err as Error).message, 'error');
    }
  };

  const handleFeedbackStatus = async (item: FeedbackDTO, status: FeedbackStatus) => {
    try {
      await api.updateFeedbackAdmin(item.id, status);
      setAnalytics((prev) => {
        if (!prev) return prev;
        const nextList = (prev.feedback ?? []).map((f) => (f.id === item.id ? { ...f, status } : f));
        const newCount = nextList.filter((f) => f.status === 'new').length;
        const avgRating =
          nextList.length > 0
            ? Number((nextList.reduce((s, f) => s + f.rating, 0) / nextList.length).toFixed(1))
            : 0;
        return {
          ...prev,
          feedback: nextList,
          feedbackSummary: { total: nextList.length, newCount, avgRating },
        };
      });
      onToast('Feedback updated', `Marked as ${status}`, 'success');
      onCatalogMutated();
    } catch (err) {
      onToast('Update failed', (err as Error).message, 'error');
    }
  };

  const handleDeleteFeedback = async (id: string) => {
    try {
      await api.deleteFeedbackAdmin(id);
      setAnalytics((prev) => {
        if (!prev) return prev;
        const nextList = (prev.feedback ?? []).filter((f) => f.id !== id);
        const newCount = nextList.filter((f) => f.status === 'new').length;
        const avgRating =
          nextList.length > 0
            ? Number((nextList.reduce((s, f) => s + f.rating, 0) / nextList.length).toFixed(1))
            : 0;
        return {
          ...prev,
          feedback: nextList,
          feedbackSummary: { total: nextList.length, newCount, avgRating },
        };
      });
      onToast('Feedback deleted', undefined, 'info');
      onCatalogMutated();
    } catch (err) {
      onToast('Delete failed', (err as Error).message, 'error');
    }
  };

  const handleCleanupDb = async () => {
    setCleaningDb(true);
    try {
      const res = await api.cleanupDatabase();
      const s = res.stats;
      const totalCleaned =
        s.expiredSessions + s.orphanedRows + s.prunedEvents + s.staleUsers + s.removedUnusedCovers;
      onToast(
        'Database cleaned',
        totalCleaned > 0
          ? `Removed ${totalCleaned} stale item(s) across sessions, events & storage.`
          : 'Already clean — zero stale items found.',
        'success'
      );
      loadAnalytics(true);
    } catch (err) {
      onToast('Cleanup failed', (err as Error).message, 'error');
    } finally {
      setCleaningDb(false);
    }
  };

  // O(n) build, O(1) per lookup — avoids O(n²) for large catalogs
  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q && statusFilter === 'all') return allTracks;
    return allTracks.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.genre.toLowerCase().includes(q) ||
        t.mood.toLowerCase().includes(q)
      );
    });
  }, [allTracks, catalogSearch, statusFilter]);

  const feedbackItems = analytics?.feedback ?? [];
  const feedbackSummary = analytics?.feedbackSummary ?? { total: 0, newCount: 0, avgRating: 0 };
  const filteredFeedback = useMemo(
    () => feedbackItems.filter((f) => feedbackFilter === 'all' || f.status === feedbackFilter),
    [feedbackItems, feedbackFilter]
  );

  if (dashboardLock.enabled && !dashboardLock.unlocked) {
    return (
      <section className="animate-enter">
        <form onSubmit={handleUnlock} className="glass-strong studio-lock-card">
          <div
            style={{
              width: 54,
              height: 54,
              borderRadius: 17,
              margin: '0 auto 14px',
              background: 'var(--accent-soft)',
              color: 'var(--accent-primary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Shield size={25} />
          </div>
          <h2 className="font-display" style={{ margin: 0, fontSize: '1.5rem', letterSpacing: '-0.02em' }}>
            Studio Locked
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: '8px 0 18px', lineHeight: 1.45 }}>
            Enter administrator password to manage security, catalog, and analytics.
          </p>

          <div style={{ position: 'relative', marginBottom: 12 }}>
            <input
              type={showPass ? 'text' : 'password'}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Dashboard password..."
              className="input-dune"
              style={{
                textAlign: 'center',
                letterSpacing: showPass ? '0.06em' : '0.16em',
                paddingLeft: 42,
                paddingRight: 42,
              }}
              disabled={cooldownLeft > 0 || unlockBusy}
            />
            <button
              type="button"
              className="btn-icon"
              onClick={() => setShowPass((s) => !s)}
              aria-label={showPass ? 'Hide password' : 'Show password'}
              style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', width: 32, height: 32 }}
            >
              {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>

          {unlockError && (
            <div style={{ color: 'var(--danger)', fontSize: '0.82rem', marginBottom: 10 }}>{unlockError}</div>
          )}
          {cooldownLeft > 0 && (
            <div className="tabular" style={{ color: 'var(--accent-primary)', fontSize: '0.84rem', marginBottom: 10 }}>
              Cooldown: {cooldownLeft}s
            </div>
          )}

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: '100%', padding: '11px 16px' }}
            disabled={unlockBusy || cooldownLeft > 0 || !passcode.trim()}
          >
            <KeyRound size={16} />
            {unlockBusy ? 'Verifying...' : 'Unlock Studio'}
          </button>
        </form>
      </section>
    );
  }

  const showSecurity = section === 'all' || section === 'security';
  const showCatalog = section === 'all' || section === 'catalog';
  const showAlgorithm = section === 'all' || section === 'algorithm';
  const showFeedback = section === 'all' || section === 'feedback';
  const showActivity = section === 'all' || section === 'activity';

  return (
    <section className="animate-enter studio-shell">
      {/* Studio Top Bar */}
      <div className="studio-topbar">
        <div>
          <h1 className="trending-title-gradient" style={{ fontSize: 'clamp(1.45rem, 2.8vw, 1.9rem)', paddingBottom: '0.08em' }}>
            Studio Control
          </h1>
          <p style={{ margin: '2px 0 0', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
            Security gates, catalog curation, recommendation weights & listener insights
          </p>
        </div>

        <div className="studio-topbar-actions">
          <button type="button" className="btn btn-primary studio-action-btn" onClick={onOpenUpload}>
            <Upload size={14} /> Upload
          </button>
          <button
            type="button"
            className="btn btn-glass studio-action-btn"
            onClick={handleCleanupDb}
            disabled={cleaningDb}
          >
            <Sparkles size={14} /> {cleaningDb ? 'Cleaning...' : 'Clean DB'}
          </button>
          <button
            type="button"
            className="btn btn-glass studio-action-btn"
            onClick={() => loadAnalytics(false)}
            disabled={refreshing}
          >
            <RefreshCw size={14} /> {refreshing ? 'Syncing...' : 'Refresh'}
          </button>
          <button type="button" className="btn btn-glass studio-action-btn" onClick={handleLockNow}>
            <Lock size={14} /> Lock Studio
          </button>
        </div>
      </div>

      {/* Unified Glass Section Navigation */}
      <div className="genre-slider-track" role="tablist" aria-label="Studio sections">
        {(
          [
            { id: 'all', label: 'All Controls' },
            { id: 'security', label: 'Locks & App' },
            { id: 'catalog', label: `Catalog (${allTracks.length})` },
            { id: 'algorithm', label: 'Algorithm' },
            {
              id: 'feedback',
              label: `Feedback (${feedbackSummary.newCount > 0 ? `${feedbackSummary.newCount} new` : feedbackSummary.total})`,
            },
            { id: 'activity', label: 'Activity' },
          ] as Array<{ id: DashSection; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={section === tab.id}
            className={`genre-pill ${section === tab.id ? 'active' : ''}`}
            onClick={() => setSection(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading && !analytics ? (
        <div className="studio-kpi-grid">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="skeleton-pulse" style={{ height: 98, borderRadius: 18 }} />
          ))}
        </div>
      ) : analytics ? (
        <>
          {/* Balanced 6-Card KPI Grid */}
          <div className="studio-kpi-grid">
            {[
              {
                label: 'Published',
                value: `${analytics.totals.publishedTracks}/${analytics.totals.tracks}`,
                sub: `${analytics.totals.tracks - analytics.totals.publishedTracks} hidden`,
                icon: BarChart3,
              },
              {
                label: 'Plays',
                value: analytics.totals.totalPlays.toLocaleString(),
                sub: `${Math.round(analytics.totals.avgCompletionRate * 100)}% completion`,
                icon: TrendingUp,
              },
              {
                label: 'Favorites',
                value: analytics.totals.totalFavorites.toLocaleString(),
                sub: 'Listener likes',
                icon: Activity,
              },
              {
                label: 'Storage',
                value: formatBytes(analytics.totals.totalStorageBytes),
                sub: 'Audio bucket',
                icon: Upload,
              },
              {
                label: 'Users',
                value: String(analytics.totals.activeGlobalSessions ?? 0),
                sub: globalEnabled ? 'Active unlocked' : 'Open access',
                icon: Users,
              },
              {
                label: 'Feedback',
                value: String(feedbackSummary.total),
                sub:
                  feedbackSummary.total > 0
                    ? `${feedbackSummary.avgRating}★ avg • ${feedbackSummary.newCount} new`
                    : 'Inbox clear',
                icon: MessageSquare,
              },
            ].map((kpi) => {
              const Icon = kpi.icon;
              return (
                <div key={kpi.label} className="surface-card studio-kpi-card">
                  <div className="studio-kpi-head">
                    <span>{kpi.label}</span>
                    <Icon size={13} style={{ color: 'var(--accent-primary)', opacity: 0.9 }} />
                  </div>
                  <div className="studio-kpi-value tabular">{kpi.value}</div>
                  <div className="studio-kpi-sub tabular">{kpi.sub}</div>
                </div>
              );
            })}
          </div>

          {/* Balanced 3-Column Security & WebApp Control Deck */}
          {showSecurity && (
            <div className="studio-control-grid">
              {/* Card 1: Global User Lock */}
              <div className="surface-card studio-card">
                <div className="studio-card-header">
                  <div className="studio-card-title">
                    <Lock size={17} style={{ color: 'var(--accent-primary)' }} />
                    <h3>Global Lock</h3>
                  </div>
                  <button
                    type="button"
                    className="btn btn-glass"
                    style={{ padding: '5px 10px', fontSize: '0.73rem', color: 'var(--danger)' }}
                    onClick={handleLockAllUsers}
                  >
                    <Users size={12} /> Lock All
                  </button>
                </div>

                <form onSubmit={handleSaveGlobalFromDashboard} className="studio-card-form">
                  <label className="studio-toggle-row">
                    <span>Require User Password</span>
                    <input
                      type="checkbox"
                      checked={globalEnabled}
                      onChange={(e) => setGlobalEnabled(e.target.checked)}
                    />
                  </label>

                  <div style={{ position: 'relative' }}>
                    <input
                      type={showNewGlobalPass ? 'text' : 'password'}
                      className="input-dune"
                      value={newGlobalPass}
                      onChange={(e) => setNewGlobalPass(e.target.value)}
                      placeholder="New password (blank to keep)"
                      style={{ paddingRight: 38 }}
                    />
                    <button
                      type="button"
                      className="btn-icon"
                      onClick={() => setShowNewGlobalPass((s) => !s)}
                      aria-label="Toggle global password visibility"
                      style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', width: 30, height: 30 }}
                    >
                      {showNewGlobalPass ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <select
                      className="select-dune"
                      value={globalAutoLock}
                      onChange={(e) => setGlobalAutoLock(Number(e.target.value))}
                      aria-label="Global auto-lock timer"
                    >
                      <option value={0}>Timer: Off</option>
                      <option value={1}>Idle: 1 min</option>
                      <option value={5}>Idle: 5 min</option>
                      <option value={15}>Idle: 15 min</option>
                      <option value={30}>Idle: 30 min</option>
                    </select>

                    <select
                      className="select-dune"
                      value={globalPauseOnLock ? 'pause' : 'continue'}
                      onChange={(e) => setGlobalPauseOnLock(e.target.value === 'pause')}
                      aria-label="Playback on lock"
                    >
                      <option value="pause">Pause audio</option>
                      <option value="continue">Keep audio</option>
                    </select>
                  </div>

                  <div className="studio-meta-bar">
                    <span>
                      Status: <strong>{globalEnabled ? 'Locked Gate' : 'Open Access'}</strong>
                    </span>
                    <span className="tabular">{analytics.totals.activeGlobalSessions ?? 0} active</span>
                  </div>

                  <div className="studio-card-footer">
                    <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                      Save Global Lock
                    </button>
                  </div>
                </form>
              </div>

              {/* Card 2: Studio Admin Lock */}
              <div className="surface-card studio-card">
                <div className="studio-card-header">
                  <div className="studio-card-title">
                    <Unlock size={17} style={{ color: 'var(--accent-primary)' }} />
                    <h3>Studio Lock</h3>
                  </div>
                  <span
                    style={{
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      padding: '3px 9px',
                      borderRadius: 999,
                      background: dashEnabled ? 'var(--accent-soft)' : 'var(--bg-surface)',
                      color: dashEnabled ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {dashEnabled ? 'Protected' : 'Open'}
                  </span>
                </div>

                <form onSubmit={handleSaveDashSecurity} className="studio-card-form">
                  <label className="studio-toggle-row">
                    <span>Require Studio Password</span>
                    <input
                      type="checkbox"
                      checked={dashEnabled}
                      onChange={(e) => setDashEnabled(e.target.checked)}
                    />
                  </label>

                  <div style={{ position: 'relative' }}>
                    <input
                      type={showNewDashPass ? 'text' : 'password'}
                      className="input-dune"
                      value={newDashPass}
                      onChange={(e) => setNewDashPass(e.target.value)}
                      placeholder="New studio password..."
                      style={{ paddingRight: 38 }}
                    />
                    <button
                      type="button"
                      className="btn-icon"
                      onClick={() => setShowNewDashPass((s) => !s)}
                      aria-label="Toggle studio password visibility"
                      style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', width: 30, height: 30 }}
                    >
                      {showNewDashPass ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>

                  <div className="studio-meta-bar">
                    <span>Scope</span>
                    <strong>Catalog, Settings & Feedback</strong>
                  </div>

                  <div className="studio-card-footer">
                    <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                      Save Studio Lock
                    </button>
                  </div>
                </form>
              </div>

              {/* Card 3: WebApp Settings */}
              <div className="surface-card studio-card">
                <div className="studio-card-header">
                  <div className="studio-card-title">
                    <Globe size={17} style={{ color: 'var(--accent-primary)' }} />
                    <h3>WebApp Settings</h3>
                  </div>
                  <span
                    style={{
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      padding: '3px 9px',
                      borderRadius: 999,
                      background: uploadsEnabled ? 'var(--accent-soft)' : 'rgba(180,60,47,0.12)',
                      color: uploadsEnabled ? 'var(--accent-primary)' : 'var(--danger)',
                    }}
                  >
                    {uploadsEnabled ? 'Uploads On' : 'Paused'}
                  </span>
                </div>

                <form onSubmit={handleSaveWebAppSettings} className="studio-card-form">
                  <label className="studio-toggle-row">
                    <span>Allow Listener Uploads</span>
                    <input
                      type="checkbox"
                      checked={uploadsEnabled}
                      onChange={(e) => setUploadsEnabled(e.target.checked)}
                    />
                  </label>

                  <div className="studio-field">
                    <span className="studio-field-label">Brand Title</span>
                    <input
                      className="input-dune"
                      value={appNameDraft}
                      onChange={(e) => setAppNameDraft(e.target.value)}
                      placeholder="App Name"
                    />
                  </div>

                  <div className="studio-meta-bar">
                    <span>Public Catalog</span>
                    <strong className="tabular">{analytics.totals.publishedTracks} live tracks</strong>
                  </div>

                  <div className="studio-card-footer">
                    <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                      Save Settings
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Algorithm Controls */}
          {showAlgorithm && algoDraft && (
            <div className="surface-card studio-card">
              <div className="studio-card-header">
                <div className="studio-card-title">
                  <Sliders size={17} style={{ color: 'var(--accent-primary)' }} />
                  <h3>Algorithm Weights</h3>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-glass"
                    style={{ padding: '7px 12px', fontSize: '0.78rem' }}
                    onClick={() => setAlgoDraft(DEFAULT_ALGO)}
                  >
                    <RotateCcw size={13} /> Reset
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ padding: '7px 14px', fontSize: '0.8rem' }}
                    onClick={handleSaveAlgo}
                    disabled={savingAlgo}
                  >
                    <Save size={14} /> {savingAlgo ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </div>

              <div className="studio-algo-groups">
                {(
                  [
                    {
                      title: 'Trending & Discovery',
                      items: [
                        ['velocityWeight', 'Play Velocity'],
                        ['completionWeight', 'Completion Rate'],
                        ['favoriteWeight', 'Favorite Ratio'],
                        ['freshnessWeight', 'Upload Freshness'],
                      ] as Array<[keyof AlgorithmConfig, string]>,
                    },
                    {
                      title: 'Smart Queue Similarity',
                      items: [
                        ['similarityGenreWeight', 'Genre Match'],
                        ['similarityMoodWeight', 'Mood Match'],
                        ['similarityArtistWeight', 'Artist Affinity'],
                        ['similarityBpmWeight', 'Tempo & Duration'],
                      ] as Array<[keyof AlgorithmConfig, string]>,
                    },
                  ]
                ).map((group) => (
                  <div key={group.title} className="studio-algo-group">
                    <div className="studio-algo-group-title">{group.title}</div>
                    {group.items.map(([key, label]) => (
                      <div key={key} className="studio-slider-row">
                        <div className="studio-slider-label">
                          <span>{label}</span>
                          <span className="tabular studio-slider-val">{algoDraft[key].toFixed(2)}</span>
                        </div>
                        <input
                          type="range"
                          className="dune-range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={algoDraft[key]}
                          onChange={(e) =>
                            setAlgoDraft((prev) => (prev ? { ...prev, [key]: Number(e.target.value) } : prev))
                          }
                          style={{
                            width: '100%',
                            '--progress': `${algoDraft[key] * 100}%`,
                          } as CSSProperties}
                        />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Catalog Moderation & Direct Preview */}
          {showCatalog && (
            <div className="surface-card studio-card">
              <div className="studio-card-header">
                <div className="studio-card-title">
                  <BarChart3 size={17} style={{ color: 'var(--accent-primary)' }} />
                  <h3>Catalog Manager ({filteredCatalog.length})</h3>
                </div>

                <div className="studio-catalog-filters">
                  <div style={{ position: 'relative', minWidth: 160, flex: 1 }}>
                    <Search
                      size={14}
                      style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
                    />
                    <input
                      className="input-dune"
                      value={catalogSearch}
                      onChange={(e) => setCatalogSearch(e.target.value)}
                      placeholder="Filter catalog..."
                      style={{ padding: '7px 10px 7px 30px', fontSize: '0.82rem' }}
                    />
                  </div>
                  <select
                    className="select-dune"
                    style={{ width: 'auto', padding: '7px 12px', fontSize: '0.82rem' }}
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as 'all' | 'published' | 'hidden')}
                    aria-label="Filter status"
                  >
                    <option value="all">All Status</option>
                    <option value="published">Published</option>
                    <option value="hidden">Hidden</option>
                  </select>
                </div>
              </div>

              {filteredCatalog.length === 0 ? (
                <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', padding: '12px 4px', textAlign: 'center' }}>
                  No matching tracks in catalog.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {filteredCatalog.map((t) => {
                    const isEditing = editingId === t.id;
                    const isCurrent = currentTrackId === t.id;
                    const isConfirmDelete = confirmDeleteId === t.id;

                    return (
                      <div key={t.id} className={`studio-track-row ${isCurrent ? 'is-active' : ''}`}>
                        {isEditing ? (
                          <div className="studio-edit-grid">
                            <div className="studio-field">
                              <span className="studio-field-label">Title</span>
                              <input className="input-dune" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} placeholder="Title" />
                            </div>
                            <div className="studio-field">
                              <span className="studio-field-label">Artist</span>
                              <input className="input-dune" value={editArtist} onChange={(e) => setEditArtist(e.target.value)} placeholder="Artist" />
                            </div>
                            <div className="studio-field">
                              <span className="studio-field-label">Album</span>
                              <input className="input-dune" value={editAlbum} onChange={(e) => setEditAlbum(e.target.value)} placeholder="Album" />
                            </div>
                            <div className="studio-field">
                              <span className="studio-field-label">Genre</span>
                              <input className="input-dune" value={editGenre} onChange={(e) => setEditGenre(e.target.value)} placeholder="Genre" />
                            </div>
                            <div className="studio-field">
                              <span className="studio-field-label">Mood</span>
                              <input className="input-dune" value={editMood} onChange={(e) => setEditMood(e.target.value)} placeholder="Mood" />
                            </div>
                            <div className="studio-field">
                              <span className="studio-field-label">BPM</span>
                              <input className="input-dune tabular" type="number" value={editBpm} onChange={(e) => setEditBpm(e.target.value)} placeholder="BPM" />
                            </div>
                            <div className="studio-field">
                              <span className="studio-field-label">Tags</span>
                              <input className="input-dune" value={editTags} onChange={(e) => setEditTags(e.target.value)} placeholder="comma-separated" />
                            </div>
                          </div>
                        ) : (
                          <div className="studio-track-main">
                            <button
                              type="button"
                              className="btn-icon"
                              style={{
                                width: 34,
                                height: 34,
                                background: isCurrent ? 'var(--accent-primary)' : 'var(--bg-surface-elevated)',
                                color: isCurrent ? '#FFFAF3' : 'var(--accent-primary)',
                                flexShrink: 0,
                              }}
                              onClick={() => onPlayTrack(t)}
                              aria-label={isCurrent && isPlaying ? `Pause ${t.title}` : `Play ${t.title}`}
                            >
                              {isCurrent && isPlaying ? <Pause size={15} /> : <Play size={15} style={{ marginLeft: 1 }} />}
                            </button>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                                <span
                                  style={{
                                    fontWeight: 600,
                                    fontSize: '0.9rem',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {t.title}
                                </span>
                                <span
                                  style={{
                                    fontSize: '0.66rem',
                                    fontWeight: 700,
                                    padding: '2px 7px',
                                    borderRadius: 999,
                                    flexShrink: 0,
                                    textTransform: 'capitalize',
                                    background: t.status === 'published' ? 'var(--accent-soft)' : 'rgba(180,60,47,0.14)',
                                    color: t.status === 'published' ? 'var(--accent-primary)' : 'var(--danger)',
                                  }}
                                >
                                  {t.status}
                                </span>
                              </div>
                              <div
                                className="tabular"
                                style={{
                                  fontSize: '0.75rem',
                                  color: 'var(--text-secondary)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                  marginTop: 2,
                                }}
                              >
                                {t.artist} • {t.genre} • {formatDuration(t.durationSec)} • {t.playCount} plays • {formatBytes(t.audioSize)}
                              </div>
                            </div>
                          </div>
                        )}

                        <div className="studio-track-actions">
                          {isEditing ? (
                            <>
                              <button type="button" className="btn-icon" style={{ color: 'var(--success)' }} onClick={() => handleSaveTrackEdit(t.id)} aria-label="Save track">
                                <Check size={16} />
                              </button>
                              <button type="button" className="btn-icon" onClick={() => setEditingId(null)} aria-label="Cancel edit">
                                <X size={16} />
                              </button>
                            </>
                          ) : isConfirmDelete ? (
                            <>
                              <button
                                type="button"
                                className="btn btn-glass"
                                style={{ padding: '5px 10px', fontSize: '0.74rem', color: 'var(--danger)' }}
                                onClick={() => handleDeleteTrack(t)}
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                className="btn btn-glass"
                                style={{ padding: '5px 9px', fontSize: '0.74rem' }}
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="btn-icon"
                                style={{ width: 32, height: 32 }}
                                onClick={() => {
                                  setEditingId(t.id);
                                  setEditTitle(t.title);
                                  setEditArtist(t.artist);
                                  setEditAlbum(t.album);
                                  setEditGenre(t.genre);
                                  setEditMood(t.mood);
                                  setEditBpm(t.bpm ? String(t.bpm) : '');
                                  setEditTags(t.tags.join(', '));
                                }}
                                aria-label={`Edit ${t.title}`}
                              >
                                <Edit3 size={15} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-glass"
                                style={{ padding: '5px 10px', fontSize: '0.75rem' }}
                                onClick={() => handleToggleTrackStatus(t)}
                              >
                                {t.status === 'published' ? (
                                  <>
                                    <EyeOff size={13} /> Hide
                                  </>
                                ) : (
                                  <>
                                    <Eye size={13} /> Publish
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                className="btn-icon"
                                style={{ width: 32, height: 32, color: 'var(--danger)' }}
                                onClick={() => setConfirmDeleteId(t.id)}
                                aria-label={`Delete ${t.title}`}
                              >
                                <Trash2 size={15} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* User Feedback Inbox */}
          {showFeedback && (
            <div className="surface-card studio-card">
              <div className="studio-card-header">
                <div className="studio-card-title">
                  <MessageSquare size={17} style={{ color: 'var(--accent-primary)' }} />
                  <h3>User Feedback</h3>
                  {feedbackSummary.newCount > 0 && (
                    <span
                      className="tabular"
                      style={{
                        fontSize: '0.7rem',
                        fontWeight: 700,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: 'var(--accent-primary)',
                        color: '#FFFAF3',
                      }}
                    >
                      {feedbackSummary.newCount} new
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {(['all', 'new', 'reviewed', 'resolved'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      className={`genre-pill ${feedbackFilter === st ? 'active' : ''}`}
                      style={{ height: 28, padding: '0 12px', fontSize: '0.74rem', textTransform: 'capitalize' }}
                      onClick={() => setFeedbackFilter(st)}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              {filteredFeedback.length === 0 ? (
                <div style={{ padding: 16, textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                  No {feedbackFilter === 'all' ? '' : `${feedbackFilter} `}feedback submitted yet.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                  {filteredFeedback.map((fb) => (
                    <div key={fb.id} className={`studio-feedback-card ${fb.status === 'new' ? 'is-new' : ''}`}>
                      <div className="studio-feedback-head">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 700, fontSize: '0.88rem' }}>{fb.userName}</span>
                          <span
                            style={{
                              fontSize: '0.68rem',
                              fontWeight: 700,
                              padding: '2px 8px',
                              borderRadius: 999,
                              background: 'var(--bg-surface-elevated)',
                              color: 'var(--accent-primary)',
                              textTransform: 'uppercase',
                              letterSpacing: '0.04em',
                            }}
                          >
                            {fb.category}
                          </span>
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 2,
                              color: 'var(--accent-primary)',
                              fontSize: '0.76rem',
                            }}
                          >
                            {Array.from({ length: fb.rating }).map((_, i) => (
                              <Star key={i} size={12} fill="currentColor" />
                            ))}
                          </span>
                        </div>

                        <div className="tabular" style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                          {fb.context} • {formatRelativeTime(fb.createdAt)} •{' '}
                          <strong style={{ color: 'var(--text-secondary)', textTransform: 'capitalize' }}>
                            {fb.status}
                          </strong>
                        </div>
                      </div>

                      <div style={{ fontSize: '0.88rem', lineHeight: 1.48, color: 'var(--text-primary)', whiteSpace: 'pre-wrap' }}>
                        {fb.message}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
                        {fb.status !== 'reviewed' && (
                          <button
                            type="button"
                            className="btn btn-glass"
                            style={{ padding: '5px 11px', fontSize: '0.74rem' }}
                            onClick={() => handleFeedbackStatus(fb, 'reviewed')}
                          >
                            Mark Reviewed
                          </button>
                        )}
                        {fb.status !== 'resolved' && (
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ padding: '5px 11px', fontSize: '0.74rem' }}
                            onClick={() => handleFeedbackStatus(fb, 'resolved')}
                          >
                            <Check size={12} /> Resolve
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-icon"
                          style={{ width: 30, height: 30, color: 'var(--danger)' }}
                          onClick={() => handleDeleteFeedback(fb.id)}
                          aria-label="Delete feedback"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Top Trending Leaderboard & Live Activity */}
          {showActivity && (
            <div className="studio-activity-grid">
              <div className="surface-card studio-card">
                <div className="studio-card-title">
                  <TrendingUp size={17} style={{ color: 'var(--accent-primary)' }} />
                  <h3>Top Ranked</h3>
                </div>
                <div className="studio-activity-list">
                  {analytics.topTrending.map((t, i) => (
                    <div
                      key={t.id}
                      className="studio-activity-item"
                      style={{ cursor: 'pointer' }}
                      onClick={() => onPlayTrack(t)}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                        <span className="tabular" style={{ fontWeight: 700, fontSize: '0.78rem', color: 'var(--accent-primary)', flexShrink: 0 }}>
                          #{i + 1}
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: '0.86rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {t.title}
                          </div>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {t.artist}
                          </div>
                        </div>
                      </div>
                      <span className="tabular" style={{ fontSize: '0.75rem', color: 'var(--text-muted)', flexShrink: 0, whiteSpace: 'nowrap' }}>
                        {t.playCount} plays
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="surface-card studio-card">
                <div className="studio-card-title">
                  <Activity size={17} style={{ color: 'var(--accent-primary)' }} />
                  <h3>Recent Activity</h3>
                </div>
                {analytics.recentEvents.length === 0 ? (
                  <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>No play activity recorded yet.</div>
                ) : (
                  <div className="studio-activity-list">
                    {analytics.recentEvents.slice(0, 12).map((ev) => (
                      <div key={ev.id} className="studio-activity-item tabular" style={{ fontSize: '0.79rem' }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
                          <strong>{ev.trackTitle}</strong> — {ev.eventType} ({ev.completionRatio}%)
                        </span>
                        <span style={{ color: 'var(--text-muted)', flexShrink: 0, whiteSpace: 'nowrap' }}>
                          {formatRelativeTime(ev.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
