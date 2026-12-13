import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { CheckCircle2, FileAudio, Loader2, RefreshCw, Trash2, Upload, X, XCircle, Files } from 'lucide-react';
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
  'Sad', 'Romantic', 'Happy', 'Bhojpuri', 'Bollywood', 'Sufi',
  'Lo-Fi', 'Chill', 'Ambient', 'Electronic', 'Acoustic',
  'Desert Blues', 'Party', 'Indie', 'Downtempo', 'Experimental',
];
const MOODS = ['Warm', 'Romantic', 'Sad', 'Happy', 'Chill', 'Energetic', 'Atmospheric', 'Serene', 'Deep', 'Soulful', 'Dreamy'];
const MAX_BYTES = 50 * 1024 * 1024;
const ALLOWED_EXT = ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'webm', 'flac'];

// ─── Single upload ──────────────────────────────────────────────────────────

function SingleUpload({
  defaultGenre,
  onUploaded,
  onClose,
  onToast,
}: UploadModalProps) {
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

  useEffect(() => () => { abortRef.current?.abort(); }, []);

  const handleAudioPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (file.size <= 0) { setError('File is empty.'); return; }
    if (!file.type.startsWith('audio/') && file.type !== 'video/webm' && !ALLOWED_EXT.includes(ext)) {
      setError('Unsupported format. Use MP3, AAC/M4A, WAV, OGG, or WebM.'); return;
    }
    if (file.size > MAX_BYTES) { setError('Maximum file size is 50 MB.'); return; }
    setAudioFile(file);
    setExtracting(true);
    try {
      const meta = await extractAudioMetadata(file);
      if (!titleDirty) setTitle(meta.title);
      if (!artistDirty) setArtist(meta.artist);
      setDurationSec(meta.durationSec);
    } finally { setExtracting(false); }
  };

  const handleCancel = () => {
    if (uploading) { abortRef.current?.abort(); setUploading(false); setProgress(0); return; }
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!audioFile) { setError('Select an audio file.'); return; }
    if (!legalConfirmed) { setError('Confirm audio rights before publishing.'); return; }
    setError(''); setUploading(true); setProgress(4);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const fd = new FormData();
      fd.append('audio', audioFile);
      fd.append('title', title.trim() || audioFile.name.replace(/\.[^.]+$/, ''));
      fd.append('artist', artist.trim() || 'Independent Nomad');
      fd.append('genre', genre); fd.append('mood', mood);
      fd.append('tags', tags); fd.append('durationSec', String(durationSec));
      fd.append('legalConfirmed', 'true');
      const created = await api.uploadTrackWithProgress(fd, setProgress, controller.signal);
      onToast('Track published', `${created.title} — ${created.artist}`, 'success');
      onUploaded(created); onClose();
    } catch (err) {
      const msg = (err as Error).message || 'Upload failed';
      if (msg !== 'Upload canceled.') { setError(msg); onToast('Upload failed', msg, 'error'); }
      else onToast('Upload canceled', undefined, 'info');
    } finally { abortRef.current = null; setUploading(false); }
  };

  return (
    <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <label style={{
        display: 'flex', alignItems: 'center', gap: 12, padding: 14, borderRadius: 16,
        border: '1.5px dashed var(--accent-primary)', background: 'var(--accent-soft)',
        cursor: uploading ? 'not-allowed' : 'pointer',
      }}>
        <input type="file" accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.webm,.flac"
          onChange={handleAudioPick} disabled={uploading} style={{ display: 'none' }} />
        <div style={{
          width: 42, height: 42, borderRadius: 12, background: 'var(--accent-primary)',
          color: '#FFFAF3', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        }}>
          <FileAudio size={20} />
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontWeight: 600, fontSize: '0.9rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {audioFile ? audioFile.name : 'Choose audio file'}
          </div>
          <div className="tabular" style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: 2 }}>
            {extracting ? 'Reading metadata...' : audioFile
              ? `${formatBytes(audioFile.size)} • ${durationSec > 0 ? formatDuration(durationSec) : 'Audio ready'}`
              : 'MP3, M4A, AAC, WAV, OGG, WebM (max 50 MB)'}
          </div>
        </div>
      </label>

      <input className="input-dune" value={title}
        onChange={(e) => { setTitle(e.target.value); setTitleDirty(true); }}
        placeholder="Song name" disabled={uploading} />
      <input className="input-dune" value={artist}
        onChange={(e) => { setArtist(e.target.value); setArtistDirty(true); }}
        placeholder="Artist name" disabled={uploading} />

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <select className="select-dune" value={genre} onChange={(e) => setGenre(e.target.value)} disabled={uploading}>
          {genreOptions.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
        <select className="select-dune" value={mood} onChange={(e) => setMood(e.target.value)} disabled={uploading}>
          {MOODS.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </div>

      <input className="input-dune" value={tags} onChange={(e) => setTags(e.target.value)}
        placeholder="Tags (optional, comma-separated)" disabled={uploading} />

      <label style={{
        display: 'flex', alignItems: 'center', gap: 10, fontSize: '0.8rem',
        color: 'var(--text-secondary)', cursor: 'pointer', padding: '8px 10px',
        borderRadius: 12, background: 'var(--bg-surface-elevated)', border: '1px solid var(--border-sand)',
      }}>
        <input type="checkbox" checked={legalConfirmed} onChange={(e) => setLegalConfirmed(e.target.checked)}
          disabled={uploading} style={{ accentColor: 'var(--accent-primary)', width: 16, height: 16 }} />
        <span>Original audio or authorized distribution rights confirmed.</span>
      </label>

      {uploading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem' }}>
            <span>{progress >= 96 ? 'Syncing live catalog...' : 'Uploading'}</span>
            <span className="tabular" style={{ fontWeight: 600 }}>{progress}%</span>
          </div>
          <div style={{ height: 6, borderRadius: 999, background: 'var(--bg-surface)', overflow: 'hidden' }}>
            <div style={{ width: `${progress}%`, height: '100%', background: 'var(--accent-primary)', transition: 'width 180ms ease' }} />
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
  );
}

// ─── Bulk upload ─────────────────────────────────────────────────────────────

type FileStatus = 'pending' | 'extracting' | 'queued' | 'uploading' | 'done' | 'error' | 'skipped';

interface BulkFile {
  id: string;
  file: File;
  title: string;
  artist: string;
  durationSec: number;
  status: FileStatus;
  progress: number;
  error: string;
}

function BulkUpload({ defaultGenre, onUploaded, onClose, onToast }: UploadModalProps) {
  const genreOptions = defaultGenre && !GENRES.includes(defaultGenre) ? [defaultGenre, ...GENRES] : GENRES;
  const [files, setFiles] = useState<BulkFile[]>([]);
  const [genre, setGenre] = useState(defaultGenre || 'Ambient');
  const [mood, setMood] = useState('Warm');
  const [legalConfirmed, setLegalConfirmed] = useState(false);
  const [running, setRunning] = useState(false);
  const [doneCount, setDoneCount] = useState(0);
  const [errorCount, setErrorCount] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const stopRef = useRef(false);
  const dropRef = useRef<HTMLDivElement>(null);

  const addFiles = useCallback(async (incoming: File[]) => {
    const valid = incoming.filter((f) => {
      const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
      return f.size > 0 && f.size <= MAX_BYTES &&
        (f.type.startsWith('audio/') || f.type === 'video/webm' || ALLOWED_EXT.includes(ext));
    });
    if (!valid.length) return;

    const entries: BulkFile[] = valid.map((f) => ({
      id: `${f.name}-${f.size}-${Math.random().toString(36).slice(2)}`,
      file: f,
      title: '',
      artist: '',
      durationSec: 0,
      status: 'extracting' as FileStatus,
      progress: 0,
      error: '',
    }));

    setFiles((prev) => [...prev, ...entries]);

    // Extract metadata for each file concurrently (capped at 4 at a time)
    const CONCURRENCY = 4;
    for (let i = 0; i < entries.length; i += CONCURRENCY) {
      const batch = entries.slice(i, i + CONCURRENCY);
      await Promise.all(batch.map(async (entry) => {
        try {
          const meta = await extractAudioMetadata(entry.file);
          setFiles((prev) => prev.map((f) =>
            f.id === entry.id
              ? { ...f, title: meta.title, artist: meta.artist, durationSec: meta.durationSec, status: 'queued' }
              : f
          ));
        } catch {
          setFiles((prev) => prev.map((f) =>
            f.id === entry.id ? { ...f, title: entry.file.name.replace(/\.[^.]+$/, ''), status: 'queued' } : f
          ));
        }
      }));
    }
  }, []);

  const handleFilePick = async (e: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    await addFiles(picked);
  };

  // Drag and drop
  useEffect(() => {
    const el = dropRef.current;
    if (!el) return;
    const prevent = (e: DragEvent) => { e.preventDefault(); e.stopPropagation(); };
    const onDrop = async (e: DragEvent) => {
      e.preventDefault(); e.stopPropagation();
      const dropped = Array.from(e.dataTransfer?.files ?? []);
      await addFiles(dropped);
    };
    el.addEventListener('dragover', prevent);
    el.addEventListener('dragleave', prevent);
    el.addEventListener('drop', onDrop);
    return () => {
      el.removeEventListener('dragover', prevent);
      el.removeEventListener('dragleave', prevent);
      el.removeEventListener('drop', onDrop);
    };
  }, [addFiles]);

  const removeFile = (id: string) => {
    setFiles((prev) => prev.filter((f) => f.id !== id));
  };

  const updateFile = (id: string, patch: Partial<BulkFile>) => {
    setFiles((prev) => prev.map((f) => f.id === id ? { ...f, ...patch } : f));
  };

  const uploadAll = async () => {
    if (!legalConfirmed) { onToast('Confirm rights', 'Check the legal box before uploading.', 'error'); return; }
    const queue = files.filter((f) => f.status === 'queued' || f.status === 'error');
    if (!queue.length) return;

    setRunning(true);
    stopRef.current = false;
    let done = 0;
    let errors = 0;

    for (const entry of queue) {
      if (stopRef.current) {
        updateFile(entry.id, { status: 'skipped' });
        continue;
      }

      updateFile(entry.id, { status: 'uploading', progress: 2, error: '' });
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const fd = new FormData();
        fd.append('audio', entry.file);
        fd.append('title', entry.title.trim() || entry.file.name.replace(/\.[^.]+$/, ''));
        fd.append('artist', entry.artist.trim() || 'Independent Nomad');
        fd.append('genre', genre);
        fd.append('mood', mood);
        fd.append('durationSec', String(entry.durationSec));
        fd.append('legalConfirmed', 'true');

        const created = await api.uploadTrackWithProgress(
          fd,
          (pct) => updateFile(entry.id, { progress: pct }),
          controller.signal
        );
        updateFile(entry.id, { status: 'done', progress: 100 });
        onUploaded(created);
        done++;
      } catch (err) {
        const msg = (err as Error).message || 'Upload failed';
        if (msg === 'Upload canceled.') {
          updateFile(entry.id, { status: 'skipped', error: 'Canceled' });
        } else {
          updateFile(entry.id, { status: 'error', error: msg, progress: 0 });
          errors++;
        }
      }
    }

    setDoneCount((p) => p + done);
    setErrorCount((p) => p + errors);
    setRunning(false);
    abortRef.current = null;

    if (done > 0 && errors === 0) {
      onToast('All uploaded', `${done} track${done > 1 ? 's' : ''} published`, 'success');
    } else if (done > 0) {
      onToast(`${done} uploaded`, `${errors} failed — retry them individually`, 'info');
    } else {
      onToast('Upload failed', `${errors} file${errors > 1 ? 's' : ''} failed`, 'error');
    }
  };

  const stopAll = () => {
    stopRef.current = true;
    abortRef.current?.abort();
  };

  const queuedCount = files.filter((f) => f.status === 'queued').length;
  const uploadingCount = files.filter((f) => f.status === 'uploading').length;
  const doneFiles = files.filter((f) => f.status === 'done').length;
  const totalActive = files.filter((f) => f.status !== 'skipped').length;
  const overallPct = totalActive > 0 ? Math.round((doneFiles / totalActive) * 100) : 0;

  const statusIcon = (f: BulkFile) => {
    if (f.status === 'done') return <CheckCircle2 size={15} style={{ color: 'var(--success, #4caf50)', flexShrink: 0 }} />;
    if (f.status === 'error') return <XCircle size={15} style={{ color: 'var(--danger)', flexShrink: 0 }} />;
    if (f.status === 'uploading') return <Loader2 size={15} style={{ color: 'var(--accent-primary)', flexShrink: 0, animation: 'spin 1s linear infinite' }} />;
    if (f.status === 'extracting') return <Loader2 size={15} style={{ color: 'var(--text-muted)', flexShrink: 0, animation: 'spin 1s linear infinite' }} />;
    if (f.status === 'skipped') return <XCircle size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />;
    return <FileAudio size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Drop zone */}
      <div
        ref={dropRef}
        style={{
          padding: 18,
          borderRadius: 16,
          border: '1.5px dashed var(--accent-primary)',
          background: 'var(--accent-soft)',
          textAlign: 'center',
          cursor: running ? 'not-allowed' : 'pointer',
          transition: 'background 0.15s',
        }}
      >
        <label style={{ cursor: running ? 'not-allowed' : 'pointer', display: 'block' }}>
          <input
            type="file"
            accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.webm,.flac"
            multiple
            onChange={handleFilePick}
            disabled={running}
            style={{ display: 'none' }}
          />
          <Files size={28} style={{ color: 'var(--accent-primary)', marginBottom: 6 }} />
          <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>
            Drop files here or click to select
          </div>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: 3 }}>
            MP3, M4A, AAC, WAV, OGG, WebM — up to 50 MB each — unlimited files
          </div>
        </label>
      </div>

      {/* Shared genre / mood */}
      {files.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <select className="select-dune" value={genre} onChange={(e) => setGenre(e.target.value)} disabled={running}>
            {genreOptions.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
          <select className="select-dune" value={mood} onChange={(e) => setMood(e.target.value)} disabled={running}>
            {MOODS.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
      )}

      {/* File list */}
      {files.length > 0 && (
        <div style={{
          maxHeight: 280,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          paddingRight: 2,
        }}>
          {files.map((f) => (
            <div
              key={f.id}
              style={{
                borderRadius: 12,
                background: 'var(--bg-surface-elevated)',
                border: `1px solid ${f.status === 'error' ? 'var(--danger)' : f.status === 'done' ? 'var(--border-sand)' : 'var(--border-sand)'}`,
                padding: '8px 10px',
                opacity: f.status === 'skipped' ? 0.45 : 1,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {statusIcon(f)}
                <div style={{ flex: 1, minWidth: 0 }}>
                  {/* Editable title / artist */}
                  <div style={{ display: 'flex', gap: 6, marginBottom: 3 }}>
                    <input
                      className="input-dune"
                      value={f.title}
                      onChange={(e) => updateFile(f.id, { title: e.target.value })}
                      placeholder="Title"
                      disabled={running || f.status === 'done'}
                      style={{ flex: 2, padding: '4px 8px', fontSize: '0.82rem', height: 28 }}
                    />
                    <input
                      className="input-dune"
                      value={f.artist}
                      onChange={(e) => updateFile(f.id, { artist: e.target.value })}
                      placeholder="Artist"
                      disabled={running || f.status === 'done'}
                      style={{ flex: 1, padding: '4px 8px', fontSize: '0.82rem', height: 28 }}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '70%' }}>
                      {f.file.name} · {formatBytes(f.file.size)}
                      {f.durationSec > 0 ? ` · ${formatDuration(f.durationSec)}` : ''}
                    </span>
                    {f.status === 'error' && (
                      <span style={{ fontSize: '0.70rem', color: 'var(--danger)', marginLeft: 6 }}>{f.error}</span>
                    )}
                  </div>
                </div>
                {/* Per-file progress bar when uploading */}
                {f.status === 'uploading' && (
                  <div style={{ width: 48, flexShrink: 0 }}>
                    <div style={{ height: 4, borderRadius: 99, background: 'var(--border-sand)', overflow: 'hidden' }}>
                      <div style={{ height: '100%', width: `${f.progress}%`, background: 'var(--accent-primary)', transition: 'width 150ms ease' }} />
                    </div>
                    <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', textAlign: 'center', marginTop: 1 }}>{f.progress}%</div>
                  </div>
                )}
                {/* Retry button for errors */}
                {f.status === 'error' && !running && (
                  <button
                    type="button"
                    className="btn-icon"
                    title="Retry"
                    onClick={() => updateFile(f.id, { status: 'queued', error: '', progress: 0 })}
                    style={{ width: 26, height: 26, flexShrink: 0 }}
                  >
                    <RefreshCw size={13} />
                  </button>
                )}
                {/* Remove button */}
                {!running && f.status !== 'uploading' && f.status !== 'done' && (
                  <button
                    type="button"
                    className="btn-icon"
                    title="Remove"
                    onClick={() => removeFile(f.id)}
                    style={{ width: 26, height: 26, flexShrink: 0 }}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Overall progress bar */}
      {running && files.length > 1 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem' }}>
            <span>Overall — {doneFiles} of {totalActive} uploaded</span>
            <span className="tabular" style={{ fontWeight: 600 }}>{overallPct}%</span>
          </div>
          <div style={{ height: 6, borderRadius: 999, background: 'var(--bg-surface)', overflow: 'hidden' }}>
            <div style={{ width: `${overallPct}%`, height: '100%', background: 'var(--accent-primary)', transition: 'width 300ms ease' }} />
          </div>
        </div>
      )}

      {/* Legal */}
      {files.length > 0 && (
        <label style={{
          display: 'flex', alignItems: 'center', gap: 10, fontSize: '0.8rem',
          color: 'var(--text-secondary)', cursor: 'pointer', padding: '8px 10px',
          borderRadius: 12, background: 'var(--bg-surface-elevated)', border: '1px solid var(--border-sand)',
        }}>
          <input
            type="checkbox"
            checked={legalConfirmed}
            onChange={(e) => setLegalConfirmed(e.target.checked)}
            disabled={running}
            style={{ accentColor: 'var(--accent-primary)', width: 16, height: 16 }}
          />
          <span>All files are original or authorized for distribution.</span>
        </label>
      )}

      {/* Actions */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 2 }}>
        {running ? (
          <button type="button" className="btn btn-glass" onClick={stopAll}>
            <X size={14} /> Stop
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-glass" onClick={onClose}>Cancel</button>
            {files.some((f) => f.status === 'queued' || f.status === 'error') && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={uploadAll}
                disabled={!legalConfirmed || files.every((f) => f.status === 'extracting')}
              >
                <Upload size={15} />
                Upload {files.filter((f) => f.status === 'queued' || f.status === 'error').length} track
                {files.filter((f) => f.status === 'queued' || f.status === 'error').length !== 1 ? 's' : ''}
              </button>
            )}
            {files.length > 0 && files.every((f) => f.status === 'done') && (
              <button type="button" className="btn btn-primary" onClick={onClose}>
                <CheckCircle2 size={15} /> Done
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ─── Shell (tab switcher) ────────────────────────────────────────────────────

export function UploadModal(props: UploadModalProps) {
  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const { onClose } = props;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="glass-strong animate-enter modal-sheet"
        style={{ maxWidth: 520 }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h2 className="font-display" style={{ margin: 0, fontSize: '1.25rem' }}>Upload Audio</h2>
          </div>
          <button className="btn-icon" onClick={onClose} aria-label="Close upload modal">
            <X size={18} />
          </button>
        </div>

        {/* Mode toggle */}
        <div style={{
          display: 'flex', gap: 4, padding: 3, borderRadius: 12,
          background: 'var(--bg-surface-elevated)', border: '1px solid var(--border-sand)',
          marginBottom: 14,
        }}>
          {(['single', 'bulk'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              style={{
                flex: 1, padding: '7px 0', borderRadius: 9, border: 'none',
                fontSize: '0.84rem', fontWeight: 600, cursor: 'pointer',
                background: mode === m ? 'var(--accent-primary)' : 'transparent',
                color: mode === m ? '#FFFAF3' : 'var(--text-secondary)',
                transition: 'all 0.15s',
              }}
            >
              {m === 'single' ? '⬆ Single' : '📦 Bulk'}
            </button>
          ))}
        </div>

        {mode === 'single' ? <SingleUpload {...props} /> : <BulkUpload {...props} />}
      </div>
    </div>
  );
}
