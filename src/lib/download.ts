import type { TrackDTO } from '../../shared/types';

const OFFLINE_CACHE_NAME = 'dune-offline-audio-v1';

function extFromMime(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes('wav')) return 'wav';
  if (m.includes('mp4') || m.includes('aac')) return 'm4a';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('webm')) return 'webm';
  if (m.includes('flac')) return 'flac';
  return 'mp3';
}

function buildDownloadFilename(track: TrackDTO): string {
  const raw = track.artist ? `${track.artist} - ${track.title}` : track.title;
  const clean = raw
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'dune-track';
  const ext = extFromMime(track.audioMime || '');
  return `${clean}.${ext}`;
}

export async function getCachedOfflineTrackUrls(): Promise<Set<string>> {
  const urls = new Set<string>();
  if (typeof window === 'undefined' || !('caches' in window)) return urls;
  try {
    const cache = await caches.open(OFFLINE_CACHE_NAME);
    const keys = await cache.keys();
    for (const req of keys) {
      try {
        const u = new URL(req.url);
        urls.add(u.pathname);
      } catch {
        urls.add(req.url);
      }
    }
  } catch {
    // ignore cache access errors
  }
  return urls;
}

export async function resolveOfflineAudioSrc(audioUrl: string): Promise<{ src: string; revoke?: () => void }> {
  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cache = await caches.open(OFFLINE_CACHE_NAME);
      const match = await cache.match(audioUrl);
      if (match) {
        const blob = await match.blob();
        const objectUrl = URL.createObjectURL(blob);
        return { src: objectUrl, revoke: () => URL.revokeObjectURL(objectUrl) };
      }
    } catch {
      // fallback to network
    }
  }
  return { src: audioUrl };
}

export async function downloadTrackForOffline(track: TrackDTO): Promise<void> {
  let blob: Blob | null = null;

  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cache = await caches.open(OFFLINE_CACHE_NAME);
      const cached = await cache.match(track.audioUrl);
      if (cached) {
        blob = await cached.blob();
      }
    } catch {
      // ignore
    }
  }

  if (!blob) {
    const res = await fetch(track.audioUrl, { credentials: 'include' });
    if (!res.ok) {
      throw new Error(`Download failed (${res.status})`);
    }
    if (typeof window !== 'undefined' && 'caches' in window) {
      try {
        const cache = await caches.open(OFFLINE_CACHE_NAME);
        await cache.put(track.audioUrl, res.clone());
      } catch {
        // ignore quota errors; still download file to device
      }
    }
    blob = await res.blob();
  }

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = buildDownloadFilename(track);
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
}
