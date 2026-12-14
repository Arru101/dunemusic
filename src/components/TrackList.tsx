import { memo } from 'react';
import { Check, Download, FolderPlus, Heart, ListPlus, Loader2, Pause, Play } from 'lucide-react';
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
  onDownload?: (track: TrackDTO) => void;
  downloadingIds?: Set<string>;
  downloadedUrls?: Set<string>;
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
  onDownload,
  downloadingIds,
  downloadedUrls,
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
              className="track-row-actions"
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
              onClick={(e) => e.stopPropagation()}
            >
              <span
                className="tabular track-row-duration"
                style={{
                  fontSize: '0.78rem',
                  color: 'var(--text-muted)',
                  marginRight: 4,
                }}
              >
                {formatDuration(track.durationSec)}
              </span>

              {onDownload && (() => {
                const isSaving = downloadingIds?.has(track.id);
                const isSaved = downloadedUrls?.has(track.audioUrl);
                return (
                  <button
                    type="button"
                    className="btn-icon"
                    style={{
                      width: 32,
                      height: 32,
                      color: isSaved ? 'var(--accent-primary)' : 'var(--text-secondary)',
                    }}
                    onClick={() => onDownload(track)}
                    disabled={isSaving}
                    title={isSaved ? 'Saved offline — click to re-download' : 'Download for offline'}
                    aria-label={`Download ${track.title}`}
                  >
                    {isSaving ? (
                      <Loader2 size={14} className="spin-icon" />
                    ) : isSaved ? (
                      <Check size={15} />
                    ) : (
                      <Download size={15} />
                    )}
                  </button>
                );
              })()}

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
                <div
                  className="btn-icon"
                  style={{ position: 'relative', width: 32, height: 32 }}
                  title="Add to playlist"
                >
                  <FolderPlus size={15} />
                  <select
                    aria-label={`Add ${track.title} to playlist`}
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) {
                        onAddToPlaylist(e.target.value, track.id);
                        e.target.value = '';
                      }
                    }}
                    style={{
                      position: 'absolute',
                      inset: 0,
                      width: '100%',
                      height: '100%',
                      opacity: 0,
                      cursor: 'pointer',
                    }}
                  >
                    <option value="" disabled>Add to playlist…</option>
                    {playlists.map((pl) => (
                      <option key={pl.id} value={pl.id}>
                        {pl.name}
                      </option>
                    ))}
                  </select>
                </div>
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
