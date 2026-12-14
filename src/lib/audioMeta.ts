export interface ExtractedAudioMeta {
  title: string;
  artist: string;
  durationSec: number;
}

let decodeQueue: Promise<unknown> = Promise.resolve();

// ─── Binary helpers ──────────────────────────────────────────────────────────

function decodeBytes(bytes: Uint8Array, encoding = 0): string {
  try {
    if (encoding === 1 || encoding === 2) {
      // UTF-16 with BOM (1) or UTF-16BE without BOM (2)
      let label = encoding === 2 ? 'utf-16be' : 'utf-16le';
      let start = 0;
      if (bytes.length >= 2) {
        if (bytes[0] === 0xfe && bytes[1] === 0xff) {
          label = 'utf-16be';
          start = 2;
        } else if (bytes[0] === 0xff && bytes[1] === 0xfe) {
          label = 'utf-16le';
          start = 2;
        }
      }
      return new TextDecoder(label).decode(bytes.subarray(start)).replace(/\0+/g, '').trim();
    }
    if (encoding === 3) {
      return new TextDecoder('utf-8').decode(bytes).replace(/\0+/g, '').trim();
    }
    return new TextDecoder('latin1').decode(bytes).replace(/\0+/g, '').trim();
  } catch {
    return '';
  }
}

function ascii(buf: Uint8Array, off: number, len: number): string {
  let s = '';
  for (let i = 0; i < len && off + i < buf.length; i++) {
    s += String.fromCharCode(buf[off + i]);
  }
  return s;
}

function u32be(buf: Uint8Array, off: number): number {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
}

function u32le(buf: Uint8Array, off: number): number {
  return (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0;
}

function syncsafe(buf: Uint8Array, off: number): number {
  return (
    ((buf[off] & 0x7f) << 21) |
    ((buf[off + 1] & 0x7f) << 14) |
    ((buf[off + 2] & 0x7f) << 7) |
    (buf[off + 3] & 0x7f)
  );
}

// ─── Embedded tag readers (ID3v2, ID3v1, MP4/M4A, Vorbis/FLAC) ───────────────

function parseId3v2(buf: Uint8Array): { title: string; artist: string } {
  if (buf.length < 10 || ascii(buf, 0, 3) !== 'ID3') return { title: '', artist: '' };
  const ver = buf[3];
  const flags = buf[5];
  const tagSize = syncsafe(buf, 6);
  const limit = Math.min(buf.length, 10 + tagSize);

  let pos = 10;
  // Skip extended header if present (bit 6)
  if ((flags & 0x40) !== 0 && pos + 4 <= limit) {
    const extSize = ver === 4 ? syncsafe(buf, pos) : u32be(buf, pos);
    pos += ver === 4 ? extSize : 4 + extSize;
  }

  let title = '';
  let artist = '';
  let albumArtist = '';

  if (ver === 2) {
    while (pos + 6 <= limit) {
      const id = ascii(buf, pos, 3);
      if (!id || id === '\0\0\0') break;
      const size = (buf[pos + 3] << 16) | (buf[pos + 4] << 8) | buf[pos + 5];
      pos += 6;
      if (size <= 0 || pos + size > limit) break;
      const enc = buf[pos];
      const text = decodeBytes(buf.subarray(pos + 1, pos + size), enc);
      if (id === 'TT2' && !title) title = text;
      else if (id === 'TP1' && !artist) artist = text;
      else if (id === 'TP2' && !albumArtist) albumArtist = text;
      pos += size;
    }
  } else {
    while (pos + 10 <= limit) {
      const id = ascii(buf, pos, 4);
      if (!id || id.charCodeAt(0) === 0) break;
      const size = ver === 4 ? syncsafe(buf, pos + 4) : u32be(buf, pos + 4);
      pos += 10;
      if (size <= 0 || pos + size > limit) break;
      if (id === 'TIT2' || id === 'TPE1' || id === 'TPE2') {
        const enc = buf[pos];
        const text = decodeBytes(buf.subarray(pos + 1, pos + size), enc);
        if (id === 'TIT2' && !title) title = text;
        else if (id === 'TPE1' && !artist) artist = text;
        else if (id === 'TPE2' && !albumArtist) albumArtist = text;
      }
      pos += size;
      if (title && artist) break;
    }
  }

  return { title, artist: artist || albumArtist };
}

function parseId3v1(tail: Uint8Array): { title: string; artist: string } {
  if (tail.length < 128) return { title: '', artist: '' };
  const start = tail.length - 128;
  if (ascii(tail, start, 3) !== 'TAG') return { title: '', artist: '' };
  const title = decodeBytes(tail.subarray(start + 3, start + 33), 0);
  const artist = decodeBytes(tail.subarray(start + 33, start + 63), 0);
  return { title, artist };
}

function findMarker(buf: Uint8Array, marker: string, from = 0, to = buf.length): number {
  const m0 = marker.charCodeAt(0);
  const m1 = marker.charCodeAt(1);
  const m2 = marker.charCodeAt(2);
  const m3 = marker.charCodeAt(3);
  const end = Math.min(to, buf.length) - 3;
  for (let i = Math.max(0, from); i <= end; i++) {
    if (buf[i] === m0 && buf[i + 1] === m1 && buf[i + 2] === m2 && buf[i + 3] === m3) return i;
  }
  return -1;
}

function parseMp4Tags(buf: Uint8Array): { title: string; artist: string } {
  const ilst = findMarker(buf, 'ilst');
  if (ilst < 4) return { title: '', artist: '' };
  const ilstSize = u32be(buf, ilst - 4);
  const limit = Math.min(buf.length, ilst - 4 + (ilstSize > 8 ? ilstSize : 65536));

  const readAtomText = (marker: string): string => {
    const idx = findMarker(buf, marker, ilst + 4, limit);
    if (idx < 4) return '';
    const atomSize = u32be(buf, idx - 4);
    const atomEnd = Math.min(limit, idx - 4 + atomSize);
    const dataIdx = findMarker(buf, 'data', idx + 4, atomEnd);
    if (dataIdx < 4 || dataIdx + 12 >= atomEnd) return '';
    const dataSize = u32be(buf, dataIdx - 4);
    const payloadStart = dataIdx + 12;
    const payloadEnd = Math.min(atomEnd, dataIdx - 4 + dataSize);
    if (payloadEnd <= payloadStart) return '';
    return new TextDecoder('utf-8').decode(buf.subarray(payloadStart, payloadEnd)).replace(/\0+/g, '').trim();
  };

  const title = readAtomText('\xA9nam');
  const artist = readAtomText('\xA9ART') || readAtomText('aART');
  return { title, artist };
}

function parseVorbisComment(buf: Uint8Array): { title: string; artist: string } {
  // Works for both FLAC metadata blocks and OGG Vorbis comment headers
  let pos = -1;
  const vorbisAt = findMarker(buf, 'vorbis', 0, Math.min(buf.length, 131072));
  if (vorbisAt > 0 && buf[vorbisAt - 1] === 3) {
    pos = vorbisAt + 6;
  } else if (ascii(buf, 0, 4) === 'fLaC') {
    let p = 4;
    while (p + 4 <= Math.min(buf.length, 131072)) {
      const header = buf[p];
      const isLast = (header & 0x80) !== 0;
      const type = header & 0x7f;
      const len = (buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3];
      p += 4;
      if (type === 4) {
        pos = p;
        break;
      }
      p += len;
      if (isLast) break;
    }
  }
  if (pos < 0 || pos + 8 > buf.length) return { title: '', artist: '' };

  const vendorLen = u32le(buf, pos);
  pos += 4 + vendorLen;
  if (pos + 4 > buf.length) return { title: '', artist: '' };

  const count = Math.min(64, u32le(buf, pos));
  pos += 4;
  let title = '';
  let artist = '';
  let albumArtist = '';

  for (let i = 0; i < count && pos + 4 <= buf.length; i++) {
    const len = u32le(buf, pos);
    pos += 4;
    if (len <= 0 || pos + len > buf.length) break;
    const entry = new TextDecoder('utf-8').decode(buf.subarray(pos, pos + len));
    pos += len;
    const eq = entry.indexOf('=');
    if (eq > 0) {
      const key = entry.slice(0, eq).trim().toUpperCase();
      const val = entry.slice(eq + 1).trim();
      if (key === 'TITLE' && !title) title = val;
      else if (key === 'ARTIST' && !artist) artist = val;
      else if (key === 'ALBUMARTIST' && !albumArtist) albumArtist = val;
    }
  }
  return { title, artist: artist || albumArtist };
}

async function readEmbeddedTags(file: File): Promise<{ title: string; artist: string }> {
  try {
    const HEAD_BYTES = Math.min(file.size, 256 * 1024);
    const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());

    // 1. Try ID3v2 (MP3, WAV, AAC)
    let tags = parseId3v2(head);
    if (tags.title || tags.artist) return tags;

    // 2. Try MP4/M4A atoms in head, or tail if moov is at the end
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (ext === 'm4a' || ext === 'mp4' || ext === 'aac') {
      tags = parseMp4Tags(head);
      if (tags.title || tags.artist) return tags;
      if (file.size > HEAD_BYTES) {
        const tailStart = Math.max(0, file.size - 256 * 1024);
        const tail = new Uint8Array(await file.slice(tailStart).arrayBuffer());
        tags = parseMp4Tags(tail);
        if (tags.title || tags.artist) return tags;
      }
    }

    // 3. Try FLAC / OGG Vorbis comments
    if (ext === 'flac' || ext === 'ogg' || ext === 'oga') {
      tags = parseVorbisComment(head);
      if (tags.title || tags.artist) return tags;
    }

    // 4. Fallback to ID3v1 at the last 128 bytes
    if (file.size >= 128) {
      const id3v1Tail = new Uint8Array(await file.slice(file.size - 128).arrayBuffer());
      tags = parseId3v1(id3v1Tail);
      if (tags.title || tags.artist) return tags;
    }
  } catch {
    // Non-fatal; filename parser handles fallback
  }
  return { title: '', artist: '' };
}

// ─── Smart filename cleaning & parsing ───────────────────────────────────────

const NOISE_BRACKET_RE =
  /[\(\[]\s*(?:(?:\d{2,4}\s*kbps)|(?:mp3|flac|wav|aac|m4a|hq|hd|4k|uhd|320k|128k|256k|lossless|official\s*(?:video|audio|music\s*video|lyric\s*video|visualizer)?|lyrics?|lyric\s*video|full\s*(?:song|audio|video)|audio\s*only|video\s*song|status|whatsapp\s*status|new\s*song|latest|pagalworld|songspk|mr-?jatt|djpunjab|pendujatt|raag\.?fm|wapking|ytmp3|spotifydown|snapsave|savefrom|mp3juices|naasongs|masstamilan|koshalworld|djmaza|webmusic|mixwap)[^)\]]*|[^\(\)\[\]]*\.(?:com|in|net|org|cc|fm|pw|io|me|pk|co)|copy|\d+)\s*[\)\]]/gi;

const TRAILING_SITE_RE =
  /\s*[-_|]\s*(?:pagalworld|songspk|mr-?jatt|djpunjab|pendujatt|ytmp3|spotifydown|official\s*(?:audio|video)|320\s*kbps|128\s*kbps|mp3\s*song).*$/i;

const GENERIC_TITLES = new Set([
  'unknown',
  'unknown title',
  'unknown track',
  'untitled',
  'track',
  'audio',
  'recording',
  'voice',
]);

function normalizeCasing(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const hasLower = /[a-z]/.test(clean);
  const hasUpper = /[A-Z]/.test(clean);
  // Only auto-title-case if the string is all-lowercase or ALL-CAPS
  if (!hasUpper || !hasLower) {
    return clean.replace(/\b([a-zA-Z])([a-zA-Z']*)/g, (_, first: string, rest: string) =>
      first.toUpperCase() + rest.toLowerCase()
    );
  }
  return clean;
}

function isGenericName(val: string): boolean {
  const low = val.trim().toLowerCase();
  return !low || GENERIC_TITLES.has(low) || /^(?:track|audio|aud|rec|recording|song|voice)[ _-]?\d+$/i.test(low);
}

export function cleanTrackText(raw: string): string {
  let s = raw
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/[\u2012\u2013\u2014\u2015\u2212]/g, '-') // normalize Unicode dashes
    .replace(NOISE_BRACKET_RE, ' ')
    .replace(TRAILING_SITE_RE, '')
    .replace(/\s*\(\s*\)\s*/g, ' ')
    .replace(/\s*\[\s*\]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip leading track numbers like "01. ", "01 - ", "Track 02 - ", "#03 "
  s = s.replace(/^(?:track\s*#?\s*\d+|#?\d{1,3})\s*(?:[.\-:]\s*|\s+-\s+)/i, '').trim();
  // Strip trailing stray hyphens/separators
  s = s.replace(/^[\-–—|:\s]+|[\-–—|:\s]+$/g, '').trim();
  return s;
}

export function parseTrackFilename(filename: string): { title: string; artist: string } {
  const cleaned = cleanTrackText(filename);
  if (!cleaned) return { title: 'Untitled Track', artist: '' };

  // Pattern 1: "Artist - Title" or "Artist - Title - Extra"
  const parts = cleaned.split(/\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    // Strip trailing noise segment if a 3rd part is just a watermark/year/bitrate
    let left = parts[0];
    let right = parts.slice(1).join(' - ');

    // Handle "01 - Artist - Title" if "01" slipped through
    if (/^\d{1,3}$/.test(left) && parts.length >= 3) {
      left = parts[1];
      right = parts.slice(2).join(' - ');
    }

    // If right side looks like "feat. X" or "ft. X", keep it with title or artist cleanly
    if (left && right) {
      return {
        artist: normalizeCasing(left),
        title: normalizeCasing(right),
      };
    }
  }

  // Pattern 2: "Title by Artist"
  const byMatch = /^(.+?)\s+by\s+(.+)$/i.exec(cleaned);
  if (byMatch && byMatch[1].trim() && byMatch[2].trim()) {
    return {
      title: normalizeCasing(byMatch[1]),
      artist: normalizeCasing(byMatch[2]),
    };
  }

  return {
    title: normalizeCasing(cleaned),
    artist: '',
  };
}

/**
 * Extracts duration via HTMLAudioElement / Web Audio API fallback and accurately
 * resolves title & artist from embedded ID3v2/ID3v1/MP4/Vorbis tags first,
 * falling back to smart filename parsing.
 */
export async function extractAudioMetadata(file: File): Promise<ExtractedAudioMeta> {
  const [embedded, durationSecRaw] = await Promise.all([
    readEmbeddedTags(file),
    new Promise<number>((resolve) => {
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
    }),
  ]);

  let durationSec = durationSecRaw;

  // Web Audio API fallback for files whose metadata probe fails.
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

  const fromName = parseTrackFilename(file.name);
  const embeddedTitle = embedded.title ? cleanTrackText(embedded.title) || embedded.title.trim() : '';
  const embeddedArtist = embedded.artist ? embedded.artist.replace(/\s+/g, ' ').trim() : '';

  const title = !isGenericName(embeddedTitle) ? normalizeCasing(embeddedTitle) : fromName.title;
  const artist = !isGenericName(embeddedArtist) ? normalizeCasing(embeddedArtist) : fromName.artist;

  return {
    title: title || 'Untitled Track',
    artist,
    durationSec: Number(durationSec.toFixed(2)),
  };
}
