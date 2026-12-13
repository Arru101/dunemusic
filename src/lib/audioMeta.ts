export interface ExtractedAudioMeta {
  title: string;
  artist: string;
  durationSec: number;
}

let decodeQueue: Promise<unknown> = Promise.resolve();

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
    }, 8000);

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

  // Web Audio API fallback for files whose metadata probe fails.
  // Decodes run strictly one-at-a-time (shared queue) with a raised size cap,
  // because concurrent decodeAudioData jobs on large buffers fail spuriously.
  if (durationSec <= 0 && file.size > 0 && file.size < 40 * 1024 * 1024) {
    const run = async () => {
      const ctx = new AudioContext();
      try {
        const buffer = await file.arrayBuffer();
        const decoded = await ctx.decodeAudioData(buffer);
        durationSec = Number.isFinite(decoded.duration) ? decoded.duration : 0;
      } finally {
        await ctx.close().catch(() => undefined);
      }
    };
    try {
      const chained = decodeQueue.then(run, run);
      decodeQueue = chained.catch(() => undefined);
      await chained;
    } catch {
      // Duration will be repaired by the server-side parser or playback backfill
    }
  }

  return {
    title,
    artist,
    durationSec: Number(durationSec.toFixed(2)),
  };
}
