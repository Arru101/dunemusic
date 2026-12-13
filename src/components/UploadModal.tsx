import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  CheckCircle2,
  FileAudio,
  Files,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import type { TrackDTO } from '../../shared/types';
import { api } from '../lib/api';
import { extractAudioMetadata } from '../lib/audioMeta';
import { formatBytes, formatDuration } from '../lib/format';

interface UploadModalProps {
  defaultGenre?: string;
  onClose: () => void;
  /** autoPlay is false for bulk uploads so batches never hijack the player */
  onUploaded: (track: TrackDTO, autoPlay?: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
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
const UPLOAD_CONCURRENCY = 3;

/** Filename -> {title, artist}. "Artist - Song.mp3" and "Artist_-_Song.mp3" both parse. */
function parseFileName(name: string): { title: string; artist: string } {
  const base = name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
  if (base.includes(' - ')) {
    const [left, ...right] = base.split(' - ');
    if (left.trim() && right.join(' - ').trim()) {
      return { artist: left.trim(), title: right.join(' - ').trim() };
    }
  }
  return { title: base || 'Untitled Track', artist: '' };
}

function isAudioFile(file: File): boolean {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return (
    file.size > 0 &&
    file.size <= MAX_BYTES &&
    (file.type.startsWith('audio/') || file.type === 'video/webm' || ALLOWED_EXT.includes(ext))
  );
}

// ─── Single upload ───────────────────────────────────────────────────────────

function SingleUpload({
  defaultGenre,
  onClose,
  onUploaded,
  onBusyChange,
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

  useEffect(() => {
    onBusyChange?.(uploading);
  }, [uploading, onBusyChange]);
  useEffect(() => () => { abortRef.current?.abort(); }, []);

  const handleAudioPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    if (!isAudioFile(file)) {
      setError(file.size > MAX_BYTES ? 'Maximum file size is 50 MB.' : 'Unsupported format. Use MP3, AAC/M4A, WAV, OGG, or WebM.');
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
      onUploaded(created, true);
      onClose();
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

type FileStatus = 'queued' | 'uploading' | 'done' | 'error' | 'skipped';

interface BulkFile {
  id: string;
  file: File;
  title: string;
  artist: string;
  durationSec: number;
  extracting: boolean;
  status: FileStatus;
  progress: number;
  error: string;
}

function BulkUpload({ defaultGenre, onClose, onUploaded, onBusyChange, onToast }: UploadModalProps) {
  const genreOptions = defaultGenre && !GENRES.includes(defaultGenre) ? [defaultGenre, ...GENRES] : GENRES;
  const [files, setFiles] = useState<BulkFile[]>([]);
  const [genre, setGenre] = useState(defaultGenre || 'Ambient');
  const [mood, setMood] = useState('Warm');
  const [legalConfirmed, setLegalConfirmed] = useState(false);
  const [running, setRunning] = useState(false);
  const stopRef = useRef(false);
  const activeControllers = useRef<Set<AbortController>>(new Set());
  const dropRef = useRef<HTMLDivElement>(null);
  // Authoritative duration store — survives state-closure staleness at upload time
  const durationRef = useRef<Map<string, number>>(new Map());
  const queueKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    onBusyChange?.(running);
  }, [running, onBusyChange]);

  // Tear down any in-flight uploads if the modal unmounts mid-batch
  useEffect(() => () => {
    stopRef.current = true;
    activeControllers.current.forEach((c) => c.abort());
    activeControllers.current.clear();
  }, []);

  const updateFile = useCallback((id: string, patch: Partial<BulkFile>) => {
    if (patch.durationSec !== undefined) durationRef.current.set(id, patch.durationSec);
    setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  }, []);

  // Measures real durations with a small parallel pool; rows stay editable while it runs
  const extractDurations = useCallback(async (entries: BulkFile[]) => {
    const CONC = 3;
    let cursor = 0;
    const workers = Array.from({ length: Math.min(CONC, entries.length) }, async () => {
      for (;;) {
        const my = cursor++;
        if (my >= entries.length) return;
        const entry = entries[my];
        try {
          const meta = await extractAudioMetadata(entry.file);
          updateFile(entry.id, { durationSec: meta.durationSec, extracting: false });
        } catch {
          updateFile(entry.id, { extracting: false });
        }
      }
    });
    await Promise.all(workers);
  }, [updateFile]);

  const addFiles = useCallback((incoming: File[]) => {
    const valid = incoming.filter(isAudioFile);
    const tooBig = incoming.filter((f) => f.size > MAX_BYTES).length;

    const newEntries: BulkFile[] = [];
    let dupes = 0;
    for (const file of valid) {
      const key = `${file.name}:${file.size}`;
      if (queueKeysRef.current.has(key)) { dupes++; continue; }
      queueKeysRef.current.add(key);
      const meta = parseFileName(file.name);
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      newEntries.push({
        id,
        file,
        title: meta.title,
        artist: meta.artist,
        durationSec: 0,
        extracting: true,
        status: 'queued',
        progress: 0,
        error: '',
      });
    }

    if (newEntries.length > 0) {
      setFiles((prev) => [...prev, ...newEntries]);
      extractDurations(newEntries);
    }
    if (dupes > 0) onToast('Duplicates skipped', `${dupes} file${dupes > 1 ? 's' : ''} already in the queue`, 'info');
    if (tooBig > 0) onToast('File too large', `${tooBig} file${tooBig > 1 ? 's' : ''} over the 50 MB limit`, 'error');
    if (valid.length === 0 && tooBig === 0 && incoming.length > 0) {
      onToast('Unsupported files', 'Use MP3, M4A, AAC, WAV, OGG or WebM audio', 'error');
    }
  }, [extractDurations, onToast]);

  const handleFilePick = (e: ChangeEvent<HTMLInputElement>) => {
    addFiles(Array.from(e.target.files ?? []));
    e.target.value = '';
  };

  // Drag & drop
  useEffect(() => {
    const el = dropRef.current;
    if (!el) return;
    const prevent = (e: DragEvent) => { e.preventDefault(); e.stopPropagation(); };
    const onDrop = (e: DragEvent) => {
      e.preventDefault(); e.stopPropagation();
      if (running) return;
      addFiles(Array.from(e.dataTransfer?.files ?? []));
    };
    el.addEventListener('dragover', prevent);
    el.addEventListener('dragleave', prevent);
    el.addEventListener('drop', onDrop);
    return () => {
      el.removeEventListener('dragover', prevent);
      el.removeEventListener('dragleave', prevent);
      el.removeEventListener('drop', onDrop);
    };
  }, [addFiles, running]);

  const removeFile = (id: string) => {
    durationRef.current.delete(id);
    setFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target) queueKeysRef.current.delete(`${target.file.name}:${target.file.size}`);
      return prev.filter((f) => f.id !== id);
    });
  };

  const uploadEntry = useCallback(async (entry: BulkFile, controller: AbortController) => {
    updateFile(entry.id, { status: 'uploading', progress: 2, error: '' });
    const fd = new FormData();
    fd.append('audio', entry.file);
    fd.append('title', entry.title.trim() || entry.file.name.replace(/\.[^.]+$/, ''));
    fd.append('artist', entry.artist.trim() || 'Independent Nomad');
    fd.append('genre', genre);
    fd.append('mood', mood);
    // Duration: prefer the already-measured value; otherwise measure inline once
    let dur = durationRef.current.get(entry.id) ?? 0;
    if (!(dur > 0)) {
      try {
        const meta = await extractAudioMetadata(entry.file);
        dur = meta.durationSec;
        updateFile(entry.id, { durationSec: dur, extracting: false });
      } catch {
        // keep 0; server/client metadata backfill still repairs it on play
      }
    }
    fd.append('durationSec', String(dur));
    fd.append('legalConfirmed', 'true');
    const created = await api.uploadTrackWithProgress(
      fd,
      (pct) => updateFile(entry.id, { progress: pct }),
      controller.signal
    );
    updateFile(entry.id, { status: 'done', progress: 100 });
    onUploaded(created, false);
  }, [genre, mood, onUploaded, updateFile]);

  const uploadAll = useCallback(async () => {
    if (!legalConfirmed) { onToast('Confirm rights', 'Check the legal box before uploading.', 'error'); return; }
    const queue = files.filter((f) => f.status === 'queued' || f.status === 'error');
    if (!queue.length) return;

    setRunning(true);
    stopRef.current = false;
    let done = 0;
    let failed = 0;
    let canceled = 0;

    // Fixed-size worker pool: 3 parallel uploads keeps batches fast without
    // saturating the connection or tripping sequential-abort cascades.
    let cursor = 0;
    const workerCount = Math.min(UPLOAD_CONCURRENCY, queue.length);
    const workers = Array.from({ length: workerCount }, async () => {
      for (;;) {
        if (stopRef.current) return;
        const my = cursor++;
        if (my >= queue.length) return;
        const entry = queue[my];
        const controller = new AbortController();
        activeControllers.current.add(controller);
        try {
          await uploadEntry(entry, controller);
          done++;
        } catch (err) {
          const msg = (err as Error).message || 'Upload failed';
          if (msg === 'Upload canceled.') {
            updateFile(entry.id, { status: 'skipped', error: 'Canceled' });
            canceled++;
          } else {
            updateFile(entry.id, { status: 'error', error: msg, progress: 0 });
            failed++;
          }
        } finally {
          activeControllers.current.delete(controller);
        }
      }
    });

    await Promise.all(workers);

    setRunning(false);

    if (canceled > 0) {
      onToast('Upload stopped', `${done} published before stopping`, 'info');
    } else if (failed === 0 && done > 0) {
      onToast('All uploaded', `${done} track${done > 1 ? 's' : ''} published`, 'success');
    } else if (done > 0) {
      onToast(`${done} uploaded`, `${failed} failed — retry failed files`, 'info');
    } else {
      onToast('Upload failed', `${failed} file${failed > 1 ? 's' : ''} failed`, 'error');
    }
  }, [files, legalConfirmed, onToast, updateFile, uploadEntry]);

  const stopAll = () => {
    stopRef.current = true;
    activeControllers.current.forEach((c) => c.abort());
    activeControllers.current.clear();
  };

  const retryFailed = () => {
    setFiles((prev) => prev.map((f) =>
      f.status === 'error' || f.status === 'skipped'
        ? { ...f, status: 'queued', error: '', progress: 0 }
        : f
    ));
  };

  const queuedCount = files.filter((f) => f.status === 'queued').length;
  const errorCount = files.filter((f) => f.status === 'error').length;
  const skippedCount = files.filter((f) => f.status === 'skipped').length;
  const doneFiles = files.filter((f) => f.status === 'done').length;
  const activeTotal = files.filter((f) => f.status !== 'skipped').length;
  const overallPct = activeTotal > 0 ? Math.round((doneFiles / activeTotal) * 100) : 0;
  const pendingCount = queuedCount + errorCount;

  const statusIcon = (f: BulkFile) => {
    if (f.status === 'done') return <CheckCircle2 size={15} style={{ color: '#4C9A62', flexShrink: 0 }} />;
    if (f.status === 'error') return <XCircle size={15} style={{ color: 'var(--danger)', flexShrink: 0 }} />;
    if (f.status === 'skipped') return <XCircle size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />;
    if (f.status === 'uploading') return <Loader2 size={15} className="spin-icon" style={{ color: 'var(--accent-primary)', flexShrink: 0 }} />;
    return <FileAudio size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Drop zone / picker */}
      <div
        ref={dropRef}
        style={{
          padding: 18,
          borderRadius: 16,
          border: '1.5px dashed var(--accent-primary)',
          background: 'var(--accent-soft)',
          textAlign: 'center',
          cursor: running ? 'not-allowed' : 'pointer',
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
          <Files size={26} style={{ color: 'var(--accent-primary)', marginBottom: 6 }} />
          <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>
            Drop files here or click to select
          </div>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: 3 }}>
            MP3, M4A, AAC, WAV, OGG, WebM — up to 50 MB each — unlimited count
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

      {/* Per-file list */}
      {files.length > 0 && (
        <div style={{ maxHeight: 280, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, paddingRight: 2 }}>
          {files.map((f) => (
            <div
              key={f.id}
              style={{
                borderRadius: 12,
                background: 'var(--bg-surface-elevated)',
                border: `1px solid ${f.status === 'error' ? 'var(--danger)' : 'var(--border-sand)'}`,
                padding: '8px 10px',
                opacity: f.status === 'skipped' ? 0.5 : 1,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {statusIcon(f)}
                <div style={{ flex: 1, minWidth: 0 }}>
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
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {f.file.name} · {formatBytes(f.file.size)}
                      {f.extracting
                        ? ' · reading duration…'
                        : f.durationSec > 0
                          ? ` · ${formatDuration(f.durationSec)}`
                          : ''}
                    </span>
                    {f.status === 'error' && f.error && (
                      <span style={{ fontSize: '0.70rem', color: 'var(--danger)', flexShrink: 0 }}>{f.error}</span>
                    )}
                  </div>
                </div>
                {f.status === 'uploading' && (
                  <div style={{ width: 48, flexShrink: 0 }}>
                    <div style={{ height: 4, borderRadius: 99, background: 'var(--border-sand)', overflow: 'hidden' }}>
                      <div style={{ height: '100%', width: `${f.progress}%`, background: 'var(--accent-primary)', transition: 'width 150ms ease' }} />
                    </div>
                    <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', textAlign: 'center', marginTop: 1 }}>{f.progress}%</div>
                  </div>
                )}
                {f.status === 'error' && !running && (
                  <button
                    type="button"
                    className="btn-icon"
                    title="Retry this file"
                    onClick={() => updateFile(f.id, { status: 'queued', error: '', progress: 0 })}
                    style={{ width: 26, height: 26, flexShrink: 0 }}
                  >
                    <RefreshCw size={13} />
                  </button>
                )}
                {!running && (f.status === 'queued' || f.status === 'error' || f.status === 'skipped') && (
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

      {/* Overall progress */}
      {(running || doneFiles > 0) && files.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem' }}>
            <span>
              {running ? 'Uploading' : 'Batch complete'} — {doneFiles}/{activeTotal} published
              {errorCount > 0 ? ` · ${errorCount} failed` : ''}
              {skippedCount > 0 ? ` · ${skippedCount} stopped` : ''}
            </span>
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
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 2, flexWrap: 'wrap' }}>
        {running ? (
          <button type="button" className="btn btn-glass" onClick={stopAll}>
            <X size={14} /> Stop uploads
          </button>
        ) : (
          <>
            {!running && (errorCount > 0 || skippedCount > 0) && doneFiles + pendingCount > 0 && (
              <button type="button" className="btn btn-glass" onClick={retryFailed}>
                <RefreshCw size={14} /> Retry failed
              </button>
            )}
            <button type="button" className="btn btn-glass" onClick={onClose}>
              {doneFiles > 0 && pendingCount === 0 ? 'Done' : 'Cancel'}
            </button>
            {pendingCount > 0 && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={uploadAll}
                disabled={!legalConfirmed || queuedCount === 0}
              >
                <Upload size={15} /> Upload {pendingCount} track{pendingCount !== 1 ? 's' : ''}
              </button>
            )}
            {doneFiles > 0 && pendingCount === 0 && (
              <button type="button" className="btn btn-primary" onClick={onClose}>
                <CheckCircle2 size={15} /> Finish
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ─── Shell ───────────────────────────────────────────────────────────────────

export function UploadModal(props: UploadModalProps) {
  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [busy, setBusy] = useState(false);
  const { onClose } = props;

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div
        className="glass-strong animate-enter modal-sheet"
        style={{ maxWidth: 520 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <h2 className="font-display" style={{ margin: 0, fontSize: '1.25rem' }}>Upload Audio</h2>
          <button className="btn-icon" onClick={busy ? undefined : onClose} aria-label="Close upload modal">
            <X size={18} />
          </button>
        </div>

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
              disabled={busy}
              style={{
                flex: 1, padding: '7px 0', borderRadius: 9, border: 'none',
                fontSize: '0.84rem', fontWeight: 600, cursor: busy ? 'not-allowed' : 'pointer',
                background: mode === m ? 'var(--accent-primary)' : 'transparent',
                color: mode === m ? '#FFFAF3' : 'var(--text-secondary)',
                transition: 'all 0.15s',
              }}
            >
              {m === 'single' ? 'Single track' : 'Bulk upload'}
            </button>
          ))}
        </div>

        {mode === 'single'
          ? <SingleUpload {...props} onBusyChange={setBusy} />
          : <BulkUpload {...props} onBusyChange={setBusy} />}
      </div>
    </div>
  );
}
