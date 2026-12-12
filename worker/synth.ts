export interface SeedSynthPreset {
  id: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  mood: string;
  tags: string[];
  bpm: number;
  durationSec: number;
  rootHz: number;
  chordIntervals: number[];
  pulseHz: number;
  palette: [string, string, string];
}

export const SEED_PRESETS: SeedSynthPreset[] = [
  {
    id: 'seed-horizon-mirage',
    title: 'Horizon Mirage',
    artist: 'Kaelen Vance',
    album: 'Alabaster Echoes',
    genre: 'Ambient',
    mood: 'Warm',
    tags: ['desert', 'analog', 'meditative', 'dawn'],
    bpm: 78,
    durationSec: 26,
    rootHz: 220, // A3
    chordIntervals: [1, 1.25, 1.5, 1.875], // Amaj7
    pulseHz: 1.3,
    palette: ['#F3DEC0', '#D48A4E', '#7A3E1D'],
  },
  {
    id: 'seed-sirocco-drift',
    title: 'Sirocco Drift',
    artist: 'Nadia Solis',
    album: 'Dune Nocturne',
    genre: 'Downtempo',
    mood: 'Atmospheric',
    tags: ['wind', 'synth', 'chill', 'evening'],
    bpm: 92,
    durationSec: 28,
    rootHz: 196, // G3
    chordIntervals: [1, 1.189, 1.498, 1.782], // Gm7
    pulseHz: 1.53,
    palette: ['#E9D5B8', '#B85D28', '#3F2D22'],
  },
  {
    id: 'seed-terracotta-pulse',
    title: 'Terracotta Pulse',
    artist: 'Tariq & The Dunes',
    album: 'Solar Caravan',
    genre: 'Electronic',
    mood: 'Energetic',
    tags: ['groove', 'warm-bass', 'sunset', 'rhythm'],
    bpm: 112,
    durationSec: 24,
    rootHz: 246.94, // B3
    chordIntervals: [1, 1.189, 1.498, 2.0],
    pulseHz: 1.86,
    palette: ['#E5B887', '#B85D28', '#5C2C14'],
  },
  {
    id: 'seed-alabaster-dawn',
    title: 'Alabaster Dawn',
    artist: 'Mireille Oued',
    album: 'Still Sands',
    genre: 'Acoustic',
    mood: 'Serene',
    tags: ['harp', 'morning', 'minimal', 'calm'],
    bpm: 72,
    durationSec: 30,
    rootHz: 261.63, // C4
    chordIntervals: [1, 1.25, 1.5, 2.25], // Cadd9
    pulseHz: 1.2,
    palette: ['#F5EFE6', '#D8C7AE', '#9A6F4E'],
  },
  {
    id: 'seed-obsidian-oasis',
    title: 'Obsidian Oasis',
    artist: 'Rami Al-Fayed',
    album: 'Midnight Erg',
    genre: 'Lo-Fi Sand',
    mood: 'Deep',
    tags: ['night', 'vinyl', 'focus', 'mellow'],
    bpm: 84,
    durationSec: 27,
    rootHz: 174.61, // F3
    chordIntervals: [1, 1.25, 1.498, 1.875], // Fmaj7
    pulseHz: 1.4,
    palette: ['#3A2D24', '#B87A4B', '#16120F'],
  },
  {
    id: 'seed-amber-caravan',
    title: 'Amber Caravan',
    artist: 'Zahara Ensemble',
    album: 'Silk & Ochre',
    genre: 'Desert Blues',
    mood: 'Soulful',
    tags: ['oud', 'ochre', 'travel', 'golden-hour'],
    bpm: 98,
    durationSec: 25,
    rootHz: 207.65, // G#3
    chordIntervals: [1, 1.189, 1.498, 1.682],
    pulseHz: 1.63,
    palette: ['#ECD5B4', '#C67237', '#4D3222'],
  },
];

/**
 * Generates a valid, warm musical 16-bit PCM WAV file in memory so starter
 * tracks play immediately with genuine HTTP 206 byte-range streaming.
 */
export function synthesizeWavTrack(preset: SeedSynthPreset): Uint8Array {
  const sampleRate = 22050;
  const numChannels = 1;
  const bitsPerSample = 16;
  const numSamples = Math.floor(sampleRate * preset.durationSec);
  const dataByteLength = numSamples * numChannels * (bitsPerSample / 8);
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // RIFF Header
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * (bitsPerSample / 8), true);
  view.setUint16(32, numChannels * (bitsPerSample / 8), true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataByteLength, true);

  const twoPi = Math.PI * 2;
  const progression = [1, 1.122, 0.891, 1.0]; // gentle harmonic drift every 6s

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    // Fade in and fade out smoothly
    const fadeIn = Math.min(1, t / 1.5);
    const fadeOut = Math.min(1, (preset.durationSec - t) / 2.0);
    const env = fadeIn * fadeOut;

    const section = Math.floor(t / 6) % progression.length;
    const harmonicShift = progression[section];
    const root = preset.rootHz * harmonicShift;

    // Warm pad chords + subtle harmonic shimmer
    let pad = 0;
    for (let c = 0; c < preset.chordIntervals.length; c++) {
      const freq = root * preset.chordIntervals[c];
      const lfo = 0.78 + 0.22 * Math.sin(twoPi * (0.18 + c * 0.05) * t);
      pad += Math.sin(twoPi * freq * t) * lfo * (0.28 / preset.chordIntervals.length);
      // Soft second harmonic for warmth
      pad += Math.sin(twoPi * freq * 2 * t) * 0.03 * lfo;
    }

    // Gentle plucked desert arpeggio
    const stepPos = (t * preset.pulseHz) % 1;
    const arpIdx = Math.floor(t * preset.pulseHz) % preset.chordIntervals.length;
    const arpEnv = Math.exp(-stepPos * 5.2);
    const arpFreq = root * 2 * preset.chordIntervals[arpIdx];
    const arp = Math.sin(twoPi * arpFreq * t) * arpEnv * 0.16;

    // Sub-bass anchor
    const bassEnv = 0.65 + 0.35 * Math.sin(twoPi * (preset.pulseHz * 0.5) * t);
    const bass = Math.sin(twoPi * (root * 0.5) * t) * bassEnv * 0.22;

    const sample = Math.max(-0.95, Math.min(0.95, (pad + arp + bass) * env));
    view.setInt16(44 + i * 2, Math.floor(sample * 32767), true);
  }

  return new Uint8Array(buffer);
}
