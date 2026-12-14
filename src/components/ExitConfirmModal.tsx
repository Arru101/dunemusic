import { LogOut, X } from 'lucide-react';
import type { TrackDTO } from '../../shared/types';
import { DuneLogo } from './DuneLogo';
import { LiveWaves } from './LiveWaves';

interface ExitConfirmModalProps {
  track?: TrackDTO | null;
  isPlaying: boolean;
  analyser: AnalyserNode | null;
  onStay: () => void;
  onExit: () => void;
}

export function ExitConfirmModal({
  track,
  isPlaying,
  analyser,
  onStay,
  onExit,
}: ExitConfirmModalProps) {
  return (
    <div className="modal-backdrop" onClick={onStay} role="dialog" aria-modal="true" aria-label="Exit confirmation">
      <div
        className="glass-strong animate-enter modal-sheet"
        style={{ maxWidth: 360, textAlign: 'center' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: 16,
            margin: '0 auto 12px',
            background: 'var(--accent-soft)',
            color: 'var(--accent-primary)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {track && isPlaying ? (
            <LiveWaves isPlaying={isPlaying} analyser={analyser} bars={5} height={20} barWidth={3} gap={2.5} />
          ) : (
            <DuneLogo size={34} />
          )}
        </div>

        <h2 className="font-display" style={{ margin: 0, fontSize: '1.25rem' }}>
          Exit Dune Music?
        </h2>
        <p
          style={{
            margin: '6px 0 20px',
            fontSize: '0.84rem',
            color: 'var(--text-secondary)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {track && isPlaying ? (
            <>
              Playing: <strong style={{ color: 'var(--text-primary)' }}>{track.title}</strong>
            </>
          ) : (
            'Do you want to stay or exit the app?'
          )}
        </p>

        <div style={{ display: 'flex', gap: 10 }}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ flex: 1, justifyContent: 'center', padding: '11px 16px' }}
            onClick={onStay}
            autoFocus
          >
            Stay
          </button>

          <button
            type="button"
            className="btn btn-glass"
            style={{
              flex: 1,
              justifyContent: 'center',
              padding: '11px 16px',
              color: 'var(--danger)',
            }}
            onClick={onExit}
          >
            <LogOut size={15} /> Exit
          </button>
        </div>

        <button
          type="button"
          className="btn-icon"
          onClick={onStay}
          aria-label="Dismiss"
          style={{ position: 'absolute', top: 14, right: 14, width: 32, height: 32 }}
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
}
