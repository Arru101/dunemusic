export interface ExtractedAudioMeta {
  title: string;
  artist: string;
  durationSec: number;
}

/**
 * Extracts duration via HTMLAudioElement / Web Audio API fallback and infers
 * title & artist from filename when a user uploads from a phone or desktop browser.
 */
export async function extractAudioMetadata(file: File): Promise<ExtractedAudioMeta> {
  const base = file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
  let title = base || 'Untitled Track';
  let artist = '';

  if (base.includes(' - ')) {
    const [left, ...right] = base.split(' - ');
    if (left.trim() && right.join(' - ').trim()) {
      artist = left.trim();
      title = right.join(' - ').trim();
    }
  }

  let durationSec = await new Promise<number>((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = 'metadata';

    const cleanup = () => {
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(objectUrl);
    };

    const timer = window.setTimeout(() => {
      cleanup();
      resolve(0);
    }, 3500);

    audio.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      cleanup();
      resolve(dur);
    };

    audio.onerror = () => {
      window.clearTimeout(timer);
      cleanup();
      resolve(0);
    };

    audio.src = objectUrl;
  });

  // Web Audio API fallback only for smaller files to avoid mobile memory spikes
  if (durationSec <= 0 && file.size > 0 && file.size < 10 * 1024 * 1024) {
    try {
      const ctx = new AudioContext();
      const buffer = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(buffer);
      durationSec = Number.isFinite(decoded.duration) ? decoded.duration : 0;
      await ctx.close();
    } catch {
      // Duration will be backfilled automatically on first playback
    }
  }

  return {
    title,
    artist,
    durationSec: Number(durationSec.toFixed(2)),
  };
}
