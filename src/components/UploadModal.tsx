import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { FileAudio, Upload, X } from 'lucide-react';
import type { TrackDTO } from '../../shared/types';
import { api } from '../lib/api';
import { extractAudioMetadata } from '../lib/audioMeta';
import { formatBytes, formatDuration } from '../lib/format';

interface UploadModalProps {
  defaultGenre?: string;
  onClose: () => void;
  onUploaded: (track: TrackDTO) => void;
  onToast: (title: string, message?: string, tone?: 'success' | 'error' | 'info') => void;
}

const GENRES = [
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
  'Indie',
  'Downtempo',
  'Experimental',
];
const MOODS = ['Warm', 'Romantic', 'Sad', 'Happy', 'Chill', 'Energetic', 'Atmospheric', 'Serene', 'Deep', 'Soulful', 'Dreamy'];
const MAX_BYTES = 50 * 1024 * 1024;

export function UploadModal({ defaultGenre, onClose, onUploaded, onToast }: UploadModalProps) {
  const genreOptions = defaultGenre && !GENRES.includes(defaultGenre) ? [defaultGenre, ...GENRES] : GENRES;
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [titleDirty, setTitleDirty] = useState(false);
  const [artistDirty, setArtistDirty] = useState(false);
  const [genre, setGenre] = useState(defaultGenre || 'Ambient');
  const [mood, setMood] = useState('Warm');
  const [tags, setTags] = useState('');
  const [durationSec, setDurationSec] = useState(0);
  const [legalConfirmed, setLegalConfirmed] = useState(false);

  const [extracting, setExtracting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleAudioPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');

    if (file.size <= 0) {
      setError('Selected file is empty (0 bytes).');
      return;
    }

    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const allowedExt = ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'webm', 'flac'];
    if (!file.type.startsWith('audio/') && file.type !== 'video/webm' && !allowedExt.includes(ext)) {
      setError('Unsupported format. Use MP3, AAC/M4A, WAV, OGG, or WebM.');
      return;
    }

    if (file.size > MAX_BYTES) {
      setError('Maximum file size is 50 MB.');
      return;
    }

    setAudioFile(file);
    setExtracting(true);
    try {
      const meta = await extractAudioMetadata(file);
      if (!titleDirty) setTitle(meta.title);
      if (!artistDirty) setArtist(meta.artist);
      setDurationSec(meta.durationSec);
    } finally {
      setExtracting(false);
    }
  };

  const handleCancel = () => {
    if (uploading) {
      abortRef.current?.abort();
      setUploading(false);
      setProgress(0);
      return;
    }
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!audioFile) {
      setError('Select an audio file.');
      return;
    }
    if (!legalConfirmed) {
      setError('Confirm audio rights before publishing.');
      return;
    }

    setError('');
    setUploading(true);
    setProgress(4);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const fd = new FormData();
      fd.append('audio', audioFile);
      fd.append('title', title.trim() || audioFile.name.replace(/\.[^.]+$/, ''));
      fd.append('artist', artist.trim() || 'Independent Nomad');
      fd.append('genre', genre);
      fd.append('mood', mood);
      fd.append('tags', tags);
      fd.append('durationSec', String(durationSec));
      fd.append('legalConfirmed', 'true');

      const created = await api.uploadTrackWithProgress(fd, setProgress, controller.signal);
      onToast('Track published', `${created.title} — ${created.artist}`, 'success');
      onUploaded(created);
      onClose();
    } catch (err) {
      const msg = (err as Error).message || 'Upload failed';
      if (msg !== 'Upload canceled.') {
        setError(msg);
        onToast('Upload failed', msg, 'error');
      } else {
        onToast('Upload canceled', undefined, 'info');
      }
    } finally {
      abortRef.current = null;
      setUploading(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={uploading ? undefined : onClose}
    >
      <div
        className="glass-strong animate-enter modal-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <h2 className="font-display" style={{ margin: 0, fontSize: '1.25rem' }}>
            Upload Audio
          </h2>
          <button className="btn-icon" onClick={handleCancel} aria-label="Close upload modal">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: 14,
              borderRadius: 16,
              border: '1.5px dashed var(--accent-primary)',
              background: 'var(--accent-soft)',
              cursor: uploading ? 'not-allowed' : 'pointer',
            }}
          >
            <input
              type="file"
              accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.webm,.flac"
              onChange={handleAudioPick}
              disabled={uploading}
              style={{ display: 'none' }}
            />
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 12,
                background: 'var(--accent-primary)',
                color: '#FFFAF3',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <FileAudio size={20} />
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 600, fontSize: '0.9rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {audioFile ? audioFile.name : 'Choose audio file'}
              </div>
              <div className="tabular" style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                {extracting
                  ? 'Reading metadata...'
                  : audioFile
                    ? `${formatBytes(audioFile.size)} • ${durationSec > 0 ? formatDuration(durationSec) : 'Audio ready'}`
                    : 'MP3, M4A, AAC, WAV, OGG, WebM (max 50 MB)'}
              </div>
            </div>
          </label>

          <input
            className="input-dune"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setTitleDirty(true);
            }}
            placeholder="Song name"
            disabled={uploading}
          />
          <input
            className="input-dune"
            value={artist}
            onChange={(e) => {
              setArtist(e.target.value);
              setArtistDirty(true);
            }}
            placeholder="Artist name"
            disabled={uploading}
          />

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <select className="select-dune" value={genre} onChange={(e) => setGenre(e.target.value)} disabled={uploading} aria-label="Genre">
              {genreOptions.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
            <select className="select-dune" value={mood} onChange={(e) => setMood(e.target.value)} disabled={uploading} aria-label="Mood">
              {MOODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <input
            className="input-dune"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="Tags (optional, comma-separated)"
            disabled={uploading}
          />

          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontSize: '0.8rem',
              color: 'var(--text-secondary)',
              cursor: 'pointer',
              padding: '8px 10px',
              borderRadius: 12,
              background: 'var(--bg-surface-elevated)',
              border: '1px solid var(--border-sand)',
            }}
          >
            <input
              type="checkbox"
              checked={legalConfirmed}
              onChange={(e) => setLegalConfirmed(e.target.checked)}
              disabled={uploading}
              style={{ accentColor: 'var(--accent-primary)', width: 16, height: 16 }}
            />
            <span>Original audio or authorized distribution rights confirmed.</span>
          </label>

          {uploading && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem' }}>
                <span>{progress >= 96 ? 'Syncing live catalog...' : 'Uploading'}</span>
                <span className="tabular" style={{ fontWeight: 600 }}>
                  {progress}%
                </span>
              </div>
              <div style={{ height: 6, borderRadius: 999, background: 'var(--bg-surface)', overflow: 'hidden' }}>
                <div
                  style={{
                    width: `${progress}%`,
                    height: '100%',
                    background: 'var(--accent-primary)',
                    transition: 'width 180ms ease',
                  }}
                />
              </div>
            </div>
          )}

          {error && <div style={{ color: 'var(--danger)', fontSize: '0.82rem' }}>{error}</div>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 2 }}>
            <button type="button" className="btn btn-glass" onClick={handleCancel}>
              {uploading ? 'Cancel Upload' : 'Cancel'}
            </button>
            <button type="submit" className="btn btn-primary" disabled={uploading || !audioFile}>
              <Upload size={15} /> {uploading ? 'Publishing...' : 'Publish'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
