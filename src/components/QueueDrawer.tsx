import { Play, RefreshCw, Sparkles, Trash2, X } from 'lucide-react';
import type { TrackDTO } from '../../shared/types';
import { formatDuration } from '../lib/format';
import { LiveWaves } from './LiveWaves';

interface QueueDrawerProps {
  open: boolean;
  currentTrack: TrackDTO | null;
  isPlaying: boolean;
  analyser: AnalyserNode | null;
  queue: TrackDTO[];
  smartQueue: TrackDTO[];
  loadingSmart: boolean;
  onClose: () => void;
  onPlayTrack: (track: TrackDTO) => void;
  onRemoveFromQueue: (index: number) => void;
  onClearQueue: () => void;
  onRefreshSmart: () => void;
}

export function QueueDrawer({
  open,
  currentTrack,
  isPlaying,
  analyser,
  queue,
  smartQueue,
  loadingSmart,
  onClose,
  onPlayTrack,
  onRemoveFromQueue,
  onClearQueue,
  onRefreshSmart,
}: QueueDrawerProps) {
  if (!open) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        background: 'rgba(22, 18, 15, 0.28)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        justifyContent: 'flex-end',
      }}
      onClick={onClose}
    >
      <aside
        className="glass-strong drawer-slide-right"
        style={{
          width: 'min(390px, 100vw)',
          height: '100dvh',
          padding: 'calc(18px + env(safe-area-inset-top)) 16px calc(108px + env(safe-area-inset-bottom))',
          overflowY: 'auto',
          overscrollBehavior: 'contain',
          borderLeft: '1px solid var(--border-sand)',
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h2 className="font-display" style={{ margin: 0, fontSize: '1.2rem' }}>
            Queue
          </h2>
          <button className="btn-icon" onClick={onClose} aria-label="Close queue">
            <X size={18} />
          </button>
        </div>

        {currentTrack && (
          <div>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: 8 }}>
              Now Playing
            </div>
            <div
              className="surface-card"
              style={{
                borderRadius: 14,
                padding: '10px 12px',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                borderColor: 'var(--accent-primary)',
              }}
            >
              <div style={{ color: 'var(--accent-primary)', display: 'flex', alignItems: 'center' }}>
                <LiveWaves isPlaying={isPlaying} analyser={analyser} bars={4} height={16} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: '0.9rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {currentTrack.title}
                </div>
                <div style={{ fontSize: '0.77rem', color: 'var(--text-secondary)' }}>{currentTrack.artist}</div>
              </div>
              <span className="tabular" style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                {formatDuration(currentTrack.durationSec)}
              </span>
            </div>
          </div>
        )}

        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)' }}>
              Up Next ({queue.length})
            </span>
            {queue.length > 0 && (
              <button
                type="button"
                className="btn btn-glass"
                style={{ padding: '4px 10px', fontSize: '0.74rem' }}
                onClick={onClearQueue}
              >
                Clear
              </button>
            )}
          </div>

          {queue.length === 0 ? (
            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', padding: '6px 2px' }}>
              Autoplay active
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {queue.map((t, idx) => (
                <div
                  key={`${t.id}-${idx}`}
                  className="surface-card"
                  style={{ borderRadius: 12, padding: '8px 10px', display: 'flex', alignItems: 'center', gap: 10 }}
                >
                  <button className="btn-icon" style={{ width: 28, height: 28 }} onClick={() => onPlayTrack(t)} aria-label={`Play ${t.title}`}>
                    <Play size={14} />
                  </button>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: '0.86rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {t.title}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>{t.artist}</div>
                    {t.reason && (
                      <div style={{ fontSize: '0.69rem', color: 'var(--accent-primary)', marginTop: 1 }}>{t.reason}</div>
                    )}
                  </div>
                  <button
                    className="btn-icon"
                    style={{ width: 28, height: 28 }}
                    onClick={() => onRemoveFromQueue(idx)}
                    aria-label="Remove from queue"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontSize: '0.72rem',
                fontWeight: 700,
                textTransform: 'uppercase',
                color: 'var(--accent-primary)',
              }}
            >
              <Sparkles size={13} /> Smart Autoplay
            </span>
            <button
              type="button"
              className="btn-icon"
              style={{ width: 28, height: 28 }}
              onClick={onRefreshSmart}
              title="Refresh"
              aria-label="Refresh smart queue"
            >
              <RefreshCw size={14} />
            </button>
          </div>

          {loadingSmart ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {[1, 2, 3].map((n) => (
                <div key={n} className="skeleton-pulse" style={{ height: 48 }} />
              ))}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {smartQueue.map((t) => (
                <div
                  key={t.id}
                  className="surface-card"
                  style={{
                    borderRadius: 12,
                    padding: '9px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    cursor: 'pointer',
                  }}
                  onClick={() => onPlayTrack(t)}
                >
                  <Play size={14} style={{ color: 'var(--accent-primary)', flexShrink: 0 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: '0.86rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {t.title}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>{t.artist}</div>
                    {t.reason && (
                      <div style={{ fontSize: '0.69rem', color: 'var(--accent-primary)', marginTop: 1 }}>{t.reason}</div>
                    )}
                  </div>
                  <span className="tabular" style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                    {formatDuration(t.durationSec)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
