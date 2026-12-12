import { memo } from 'react';
import { Heart, ListPlus, Pause, Play } from 'lucide-react';
import type { PlaylistDTO, TrackDTO } from '../../shared/types';
import { formatDuration } from '../lib/format';
import { LiveWaves } from './LiveWaves';

interface TrackListProps {
  tracks: TrackDTO[];
  currentTrackId: string | null;
  isPlaying: boolean;
  analyser: AnalyserNode | null;
  playlists?: PlaylistDTO[];
  startIndex?: number;
  onPlay: (track: TrackDTO) => void;
  onToggleFavorite: (track: TrackDTO) => void;
  onQueueNext: (track: TrackDTO) => void;
  onAddToPlaylist?: (playlistId: string, trackId: string) => void;
  extraAction?: (track: TrackDTO) => { label: string; onClick: () => void } | null;
}

export const TrackList = memo(function TrackList({
  tracks,
  currentTrackId,
  isPlaying,
  analyser,
  playlists = [],
  startIndex = 0,
  onPlay,
  onToggleFavorite,
  onQueueNext,
  onAddToPlaylist,
  extraAction,
}: TrackListProps) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      }}
    >
      {tracks.map((track, idx) => {
        const isCurrent = currentTrackId === track.id;
        const extra = extraAction?.(track) ?? null;

        return (
          <div
            key={track.id}
            role="button"
            tabIndex={0}
            onClick={() => onPlay(track)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onPlay(track);
              }
            }}
            className={`list-player-row ${isCurrent ? 'active-row' : ''}`}
            aria-current={isCurrent ? 'true' : undefined}
            style={{
              display: 'grid',
              gridTemplateColumns: '40px minmax(0, 1fr) auto',
              alignItems: 'center',
              gap: 12,
              padding: '12px 14px',
              borderRadius: 16,
              cursor: 'pointer',
              transition: 'background-color 200ms var(--ease-dune), transform 180ms var(--ease-dune)',
            }}
          >
            {/* Play / Live Music Waves Indicator */}
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 10,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: isCurrent ? 'var(--accent-primary)' : 'var(--text-muted)',
                background: isCurrent ? 'var(--bg-surface-elevated)' : 'transparent',
              }}
            >
              {isCurrent ? (
                <LiveWaves isPlaying={isPlaying} analyser={analyser} bars={4} height={16} barWidth={3} gap={2} />
              ) : (
                <span className="row-index-play">
                  <span className="tabular row-num" style={{ fontSize: '0.8rem', fontWeight: 600 }}>
                    {String(startIndex + idx + 1).padStart(2, '0')}
                  </span>
                  <Play size={15} className="row-play-icon" />
                </span>
              )}
            </div>

            {/* Minimal Song Name + Artist Name */}
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  minWidth: 0,
                }}
              >
                <span
                  style={{
                    fontWeight: isCurrent ? 700 : 600,
                    fontSize: '0.94rem',
                    color: isCurrent ? 'var(--accent-primary)' : 'var(--text-primary)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {track.title}
                </span>
                {isCurrent && (
                  <span
                    aria-label={isPlaying ? 'Playing' : 'Paused'}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      color: 'var(--accent-primary)',
                      flexShrink: 0,
                    }}
                  >
                    {isPlaying ? <Pause size={12} /> : <Play size={12} />}
                  </span>
                )}
              </div>
              <div
                style={{
                  fontSize: '0.8rem',
                  color: 'var(--text-secondary)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  marginTop: 2,
                }}
              >
                {track.artist}
              </div>
            </div>

            {/* Duration & Minimal Actions */}
            <div
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
              onClick={(e) => e.stopPropagation()}
            >
              <span
                className="tabular"
                style={{
                  fontSize: '0.78rem',
                  color: 'var(--text-muted)',
                  marginRight: 4,
                }}
              >
                {formatDuration(track.durationSec)}
              </span>

              <button
                type="button"
                className="btn-icon"
                style={{ width: 32, height: 32 }}
                onClick={() => onQueueNext(track)}
                title="Play next"
                aria-label={`Queue ${track.title}`}
              >
                <ListPlus size={15} />
              </button>

              {onAddToPlaylist && playlists.length > 0 && (
                <select
                  className="hide-on-mobile"
                  aria-label={`Add ${track.title} to playlist`}
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) {
                      onAddToPlaylist(e.target.value, track.id);
                      e.target.value = '';
                    }
                  }}
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: 999,
                    border: '1px solid transparent',
                    background: 'transparent',
                    color: 'var(--text-secondary)',
                    cursor: 'pointer',
                    fontSize: '0.82rem',
                    textAlign: 'center',
                  }}
                  title="Add to playlist"
                >
                  <option value="" disabled>
                    +
                  </option>
                  {playlists.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      {pl.name}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                className="btn-icon"
                style={{
                  width: 32,
                  height: 32,
                  color: track.isFavorited ? 'var(--accent-primary)' : 'var(--text-secondary)',
                }}
                onClick={() => onToggleFavorite(track)}
                aria-label={track.isFavorited ? 'Remove favorite' : 'Favorite'}
                title="Favorite (L)"
              >
                <Heart size={15} fill={track.isFavorited ? 'currentColor' : 'none'} />
              </button>

              {extra && (
                <button
                  type="button"
                  className="btn btn-glass"
                  style={{ padding: '4px 10px', fontSize: '0.74rem' }}
                  onClick={extra.onClick}
                >
                  {extra.label}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
});
