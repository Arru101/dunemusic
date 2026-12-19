import type {
  AlgorithmConfig,
  AppSettings,
  BootstrapResponse,
  DashboardAnalytics,
  FeedbackCategory,
  FeedbackDTO,
  FeedbackStatus,
  LockPublicState,
  LockScope,
  PlaylistDTO,
  SmartQueueResponse,
  TrackDTO,
  TrackStatus,
} from '../../shared/types';

const TOKEN_KEYS: Record<LockScope, string> = {
  global: 'dune_global_lock_token',
  dashboard: 'dune_dashboard_lock_token',
};

export function getStoredLockToken(scope: LockScope): string {
  try {
    return sessionStorage.getItem(TOKEN_KEYS[scope]) ?? '';
  } catch {
    return '';
  }
}

export function setStoredLockToken(scope: LockScope, token: string | null) {
  try {
    if (!token) {
      sessionStorage.removeItem(TOKEN_KEYS[scope]);
    } else {
      sessionStorage.setItem(TOKEN_KEYS[scope], token);
    }
  } catch {
    // ignore restricted storage environments
  }
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);

  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = new Error(String(data.error ?? `Request failed (${res.status})`)) as Error & {
      status?: number;
      code?: string;
      retryAfterSec?: number;
      lockedUntil?: number;
    };
    err.status = res.status;
    err.code = typeof data.code === 'string' ? data.code : undefined;
    err.retryAfterSec = typeof data.retryAfterSec === 'number' ? data.retryAfterSec : undefined;
    err.lockedUntil = typeof data.lockedUntil === 'number' ? data.lockedUntil : undefined;
    throw err;
  }

  return data as T;
}

export const api = {
  bootstrap: () => apiFetch<BootstrapResponse>('/api/bootstrap'),

  getSyncVersion: () =>
    apiFetch<{ version: number; trackCount: number; lastUpdated: number }>('/api/sync/version'),

  searchTracks: (params: { q?: string; genre?: string; dateFilter?: string; sort?: string }) => {
    const sp = new URLSearchParams();
    if (params.q) sp.set('q', params.q);
    if (params.genre) sp.set('genre', params.genre);
    if (params.dateFilter) sp.set('dateFilter', params.dateFilter);
    if (params.sort) sp.set('sort', params.sort);
    return apiFetch<{ tracks: TrackDTO[] }>(`/api/tracks?${sp.toString()}`);
  },

  toggleFavorite: (trackId: string) =>
    apiFetch<{ trackId: string; isFavorited: boolean; favoriteCount: number }>(
      `/api/favorites/${encodeURIComponent(trackId)}`,
      { method: 'POST' }
    ),

  recordPlayEvent: (payload: {
    trackId: string;
    eventType: 'play' | 'progress' | 'complete' | 'skip';
    listenedSec?: number;
    durationSec?: number;
  }) =>
    apiFetch<{ ok: boolean }>('/api/events/play', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getSmartQueue: (
    currentTrackId: string,
    recentIds: string[],
    limit = 8,
    options?: { skippedIds?: string[]; mode?: 'smart' | 'shuffle' }
  ) => {
    const sp = new URLSearchParams({
      currentTrackId,
      recentIds: recentIds.join(','),
      limit: String(limit),
    });
    if (options?.skippedIds && options.skippedIds.length > 0) {
      sp.set('skippedIds', options.skippedIds.join(','));
    }
    if (options?.mode) {
      sp.set('mode', options.mode);
    }
    return apiFetch<SmartQueueResponse>(`/api/queue/smart?${sp.toString()}`);
  },

  createPlaylist: (name: string, description = '', trackIds: string[] = []) =>
    apiFetch<{ playlist: PlaylistDTO }>('/api/playlists', {
      method: 'POST',
      body: JSON.stringify({ name, description, trackIds }),
    }),

  addTrackToPlaylist: (playlistId: string, trackId: string) =>
    apiFetch<{ ok: boolean }>(`/api/playlists/${encodeURIComponent(playlistId)}/tracks`, {
      method: 'POST',
      body: JSON.stringify({ trackId }),
    }),

  removeTrackFromPlaylist: (playlistId: string, trackId: string) =>
    apiFetch<{ ok: boolean }>(
      `/api/playlists/${encodeURIComponent(playlistId)}/tracks/${encodeURIComponent(trackId)}`,
      { method: 'DELETE' }
    ),

  updatePlaylist: (
    playlistId: string,
    patch: { name?: string; description?: string; trackIds?: string[] }
  ) =>
    apiFetch<{ ok: boolean; playlist: { id: string; name: string; description: string; trackIds?: string[] } }>(
      `/api/playlists/${encodeURIComponent(playlistId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) }
    ),

  deletePlaylist: (playlistId: string) =>
    apiFetch<{ ok: boolean }>(`/api/playlists/${encodeURIComponent(playlistId)}`, {
      method: 'DELETE',
    }),

  unlockScope: async (scope: LockScope, passcode: string) => {
    const res = await apiFetch<{ ok: boolean; lock: LockPublicState }>(`/api/locks/${scope}/unlock`, {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
    return res;
  },

  lockScope: async (scope: LockScope) => {
    const res = await apiFetch<{ ok: boolean; lock: LockPublicState }>(`/api/locks/${scope}/lock`, {
      method: 'POST',
    });
    return res;
  },

  configureLock: async (
    scope: LockScope,
    config: { enabled?: boolean; newPasscode?: string; autoLockMinutes?: number; pauseOnLock?: boolean }
  ) => {
    const res = await apiFetch<{ ok: boolean; lock: LockPublicState }>(`/api/locks/${scope}/config`, {
      method: 'PUT',
      body: JSON.stringify(config),
    });
    return res;
  },

  getDashboardAnalytics: () =>
    apiFetch<{ analytics: DashboardAnalytics; allTracks: TrackDTO[] }>('/api/admin/analytics'),

  updateTrackAdmin: (
    id: string,
    patch: Partial<{
      title: string;
      artist: string;
      album: string;
      genre: string;
      mood: string;
      bpm: number | null;
      tags: string[];
      status: TrackStatus;
    }>
  ) =>
    apiFetch<{ track: TrackDTO }>(`/api/admin/tracks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteTrackAdmin: (id: string) =>
    apiFetch<{ ok: boolean; id: string }>(`/api/admin/tracks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  updateAlgorithm: (patch: Partial<AlgorithmConfig>) =>
    apiFetch<{ ok: boolean; algorithm: AlgorithmConfig }>('/api/admin/algorithm', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  lockAllUsersGlobal: async () => {
    const res = await apiFetch<{ ok: boolean; lock: LockPublicState }>('/api/admin/locks/global/lock-all', {
      method: 'POST',
    });
    return res;
  },

  getAppSettingsAdmin: () => apiFetch<{ appSettings: AppSettings }>('/api/admin/settings'),

  updateAppSettingsAdmin: (patch: Partial<AppSettings>) =>
    apiFetch<{ ok: boolean; appSettings: AppSettings }>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  submitFeedback: (payload: {
    category: FeedbackCategory;
    rating: number;
    userName?: string;
    message: string;
    context?: string;
  }) =>
    apiFetch<{ feedback: FeedbackDTO }>('/api/feedback', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateFeedbackAdmin: (id: string, status: FeedbackStatus) =>
    apiFetch<{ ok: boolean; id: string; status: FeedbackStatus }>(
      `/api/admin/feedback/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    ),

  deleteFeedbackAdmin: (id: string) =>
    apiFetch<{ ok: boolean; id: string }>(`/api/admin/feedback/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  cleanupDatabase: () =>
    apiFetch<{
      ok: boolean;
      stats: {
        expiredSessions: number;
        orphanedRows: number;
        prunedEvents: number;
        staleUsers: number;
        removedUnusedCovers: number;
      };
    }>('/api/admin/maintenance/cleanup', { method: 'POST' }),

  uploadTrackWithProgress: (
    formData: FormData,
    onProgress: (pct: number) => void,
    signal?: AbortSignal
  ): Promise<TrackDTO> =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/tracks/upload');
      xhr.withCredentials = true;
      xhr.timeout = 120_000;

      const onAbortSignal = () => xhr.abort();
      if (signal) {
        if (signal.aborted) {
          reject(new Error('Upload canceled.'));
          return;
        }
        signal.addEventListener('abort', onAbortSignal, { once: true });
      }

      const cleanup = () => {
        if (signal) signal.removeEventListener('abort', onAbortSignal);
      };

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          onProgress(Math.min(96, Math.round((ev.loaded / ev.total) * 100)));
        }
      };

      xhr.onload = () => {
        cleanup();
        try {
          const parsed = JSON.parse(xhr.responseText || '{}') as { track?: TrackDTO; error?: string };
          if (xhr.status >= 200 && xhr.status < 300 && parsed.track) {
            onProgress(100);
            resolve(parsed.track);
          } else {
            reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
          }
        } catch {
          reject(
            new Error(
              xhr.status === 413
                ? 'File exceeds the 50 MB server limit.'
                : `Upload failed (${xhr.status || 'server error'}).`
            )
          );
        }
      };

      xhr.onerror = () => {
        cleanup();
        reject(new Error('Network error while uploading audio.'));
      };
      xhr.ontimeout = () => {
        cleanup();
        reject(new Error('Upload timed out. Check your connection and try again.'));
      };
      xhr.onabort = () => {
        cleanup();
        reject(new Error('Upload canceled.'));
      };
      xhr.send(formData);
    }),
};
