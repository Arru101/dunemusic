import { LogOut, Power, X } from 'lucide-react';
import type { TrackDTO } from '../../shared/types';
import { LiveWaves } from './LiveWaves';

interface ExitConfirmModalProps {
  track: TrackDTO;
  isPlaying: boolean;
  analyser: AnalyserNode | null;
  onClosePlayer: () => void;
  onStay: () => void;
  onExit: () => void;
}

export function ExitConfirmModal({
  track,
  isPlaying,
  analyser,
  onClosePlayer,
  onStay,
  onExit,
}: ExitConfirmModalProps) {
  return (
    <div className="modal-backdrop" onClick={onStay} role="dialog" aria-modal="true" aria-label="Exit confirmation">
      <div
        className="glass-strong animate-enter modal-sheet"
        style={{ maxWidth: 380, textAlign: 'center' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            width: 50,
            height: 50,
            borderRadius: 16,
            margin: '0 auto 12px',
            background: 'var(--accent-soft)',
            color: 'var(--accent-primary)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <LiveWaves isPlaying={isPlaying} analyser={analyser} bars={5} height={20} barWidth={3} gap={2.5} />
        </div>

        <h2 className="font-display" style={{ margin: 0, fontSize: '1.25rem' }}>
          Leave Dune Music?
        </h2>
        <p
          style={{
            margin: '6px 0 18px',
            fontSize: '0.84rem',
            color: 'var(--text-secondary)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
          title={`${track.title} — ${track.artist}`}
        >
          {isPlaying ? 'Playing: ' : 'Paused: '}
          <strong style={{ color: 'var(--text-primary)' }}>{track.title}</strong>
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ width: '100%', justifyContent: 'center', padding: '11px 16px' }}
            onClick={onStay}
            autoFocus
          >
            Stay & Keep Listening
          </button>

          <button
            type="button"
            className="btn btn-glass"
            style={{ width: '100%', justifyContent: 'center', padding: '10px 16px' }}
            onClick={onClosePlayer}
          >
            <Power size={15} /> Close Player
          </button>

          <button
            type="button"
            className="btn btn-glass"
            style={{
              width: '100%',
              justifyContent: 'center',
              padding: '10px 16px',
              color: 'var(--danger)',
            }}
            onClick={onExit}
          >
            <LogOut size={15} /> Exit App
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
