/**
 * Server-side audio duration parsing from raw bytes.
 * Supports MP3 (CBR + Xing/Info VBR), WAV (RIFF/fmt/data), and M4A/MP4 (mvhd).
 * All lookups are marker-search based, so sliced head/tail buffers work.
 */

function ascii(buf: Uint8Array, off: number, len: number): string {
  let s = '';
  for (let i = 0; i < len; i++) s += String.fromCharCode(buf[off + i] ?? 0);
  return s;
}

function u32be(buf: Uint8Array, off: number): number {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
}

function u32le(buf: Uint8Array, off: number): number {
  return (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0;
}

function indexOfMarker(buf: Uint8Array, marker: string, from = 0, to = buf.length): number {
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

// ─── MP3 ─────────────────────────────────────────────────────────────────────

const MP3_BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MP3_BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const MP3_SAMPLE_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000], // MPEG1
  2: [22050, 24000, 16000], // MPEG2
  0: [11025, 12000, 8000],  // MPEG2.5
};

function parseMp3Duration(buf: Uint8Array, totalSize: number): number | null {
  // Skip ID3v2 tag if present ("ID3" then 6-byte size with syncsafe ints)
  let start = 0;
  if (ascii(buf, 0, 3) === 'ID3' && buf.length > 10) {
    const sz = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
    start = 10 + sz;
  }

  // Find first frame sync (0xFF Ex)
  let frameAt = -1;
  for (let i = start; i < Math.min(buf.length - 4, start + 64 * 1024); i++) {
    if (buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0) {
      const versionBits = (buf[i + 1] >> 3) & 0x03;
      const layerBits = (buf[i + 1] >> 1) & 0x03;
      if (versionBits !== 1 && layerBits !== 0) { frameAt = i; break; }
    }
  }
  if (frameAt < 0) return null;

  const h = buf.subarray(frameAt, frameAt + 4);
  const versionBits = (h[1] >> 3) & 0x03; // 3=MPEG1, 2=MPEG2, 0=MPEG2.5
  const layerBits = (h[1] >> 1) & 0x03;   // 1=Layer3, 2=Layer2, 3=Layer1
  const bitrateIdx = (h[2] >> 4) & 0x0f;
  const sampleIdx = (h[2] >> 2) & 0x03;
  const channelMode = (h[3] >> 6) & 0x03;

  const sampleRates = MP3_SAMPLE_RATES[versionBits];
  const sampleRate = sampleRates?.[sampleIdx];
  if (!sampleRate) return null;

  const bitrateTable = versionBits === 3 ? MP3_BITRATES_V1_L3 : MP3_BITRATES_V2_L3;
  let kbps = layerBits === 1 ? (bitrateTable[bitrateIdx] || 0) : (bitrateTable[bitrateIdx] || 0);
  if (!kbps) return null;

  const samplesPerFrame =
    layerBits === 1 // Layer III
      ? versionBits === 3 ? 1152 : 576
      : layerBits === 2 // Layer II
        ? 1152
        : 384; // Layer I

  // Xing / Info header carries an exact frame count for VBR files
  const tagScan = buf.subarray(frameAt, Math.min(buf.length, frameAt + 200));
  const xingAt = indexOfMarker(tagScan, 'Xing') >= 0
    ? indexOfMarker(tagScan, 'Xing')
    : indexOfMarker(tagScan, 'Info');
  if (xingAt >= 0) {
    const flags = u32be(buf, frameAt + xingAt + 4);
    if (flags & 0x0001) {
      const frames = u32be(buf, frameAt + xingAt + 8);
      if (frames > 0) return Number(((frames * samplesPerFrame) / sampleRate).toFixed(3));
    }
  }

  // CBR estimate from payload size and bitrate
  const headerBytes = start > 0 ? start : 0;
  const usable = Math.max(0, totalSize - headerBytes - (totalSize > 0 ? 1 : 0));
  return Number(((usable * 8) / (kbps * 1000)).toFixed(3));
}

// ─── WAV ─────────────────────────────────────────────────────────────────────

function parseWavDuration(buf: Uint8Array, totalSize: number): number | null {
  if (buf.length < 44 || ascii(buf, 0, 4) !== 'RIFF' || ascii(buf, 8, 4) !== 'WAVE') return null;

  let byteRate = 0;
  let dataBytes = 0;
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = ascii(buf, pos, 4);
    const size = u32le(buf, pos + 4);
    if (id === 'fmt ' && pos + 24 <= buf.length) {
      byteRate = u32le(buf, pos + 16);
    } else if (id === 'data') {
      dataBytes = size > 0 ? size : Math.max(0, totalSize - pos - 8);
      break;
    }
    pos += 8 + size + (size & 1);
  }

  if (byteRate <= 0) return null;
  if (dataBytes <= 0) dataBytes = Math.max(0, totalSize - 44);
  return Number((dataBytes / byteRate).toFixed(3));
}

// ─── M4A / MP4 ───────────────────────────────────────────────────────────────

function parseMp4Duration(buf: Uint8Array): number | null {
  const mvhd = indexOfMarker(buf, 'mvhd');
  if (mvhd < 0 || mvhd + 4 + 32 > buf.length) return null;

  const version = buf[mvhd + 4];
  let timescale = 0;
  let duration = 0;
  if (version === 1) {
    timescale = u32be(buf, mvhd + 20);
    // 64-bit duration: use only low 32 bits (durations fit comfortably)
    duration = u32be(buf, mvhd + 28);
  } else {
    timescale = u32be(buf, mvhd + 12);
    duration = u32be(buf, mvhd + 16);
  }
  if (timescale <= 0 || duration <= 0) return null;
  return Number((duration / timescale).toFixed(3));
}

// ─── Public entry ────────────────────────────────────────────────────────────

export function parseAudioDuration(
  buf: Uint8Array,
  ext: string,
  totalSize: number
): number | null {
  try {
    switch (ext) {
      case 'mp3':
        return parseMp3Duration(buf, totalSize);
      case 'wav':
        return parseWavDuration(buf, totalSize);
      case 'm4a':
      case 'mp4':
      case 'aac':
        return parseMp4Duration(buf);
      default:
        return null;
    }
  } catch {
    return null;
  }
}
