import { memo, type CSSProperties } from 'react';
import { Pause, Play } from 'lucide-react';
import type { TrackDTO } from '../../shared/types';

interface RecentPlayedCdsProps {
  tracks: TrackDTO[];
  currentTrackId: string | null;
  isPlaying: boolean;
  onPlay: (track: TrackDTO) => void;
}

export const RecentPlayedCds = memo(function RecentPlayedCds({
  tracks,
  currentTrackId,
  isPlaying,
  onPlay,
}: RecentPlayedCdsProps) {
  if (tracks.length === 0) return null;

  return (
    <section className="recent-cds-section" aria-label="Recently played">
      <div className="recent-cds-header">
        <span className="recent-cds-label">Recently Played</span>
      </div>

      <div className="recent-cds-row">
        {tracks.slice(0, 3).map((track) => {
          const isCurrent = currentTrackId === track.id;
          const spinning = isCurrent && isPlaying;
          const accent = track.coverPalette || '#D48A4E';

          return (
            <button
              key={track.id}
              type="button"
              className={`recent-cd-btn ${isCurrent ? 'is-active' : ''} ${spinning ? 'is-playing' : ''}`}
              onClick={() => onPlay(track)}
              title={`${track.title} — ${track.artist}`}
              aria-label={`${spinning ? 'Pause' : 'Play'} ${track.title} by ${track.artist}`}
            >
              <span className="recent-cd-stage" aria-hidden="true">
                {spinning && <span className="recent-cd-halo" style={{ '--cd-accent': accent } as CSSProperties} />}
                <span
                  className={`recent-cd-disc ${spinning ? 'is-spinning' : ''}`}
                  style={{ '--cd-accent': accent } as CSSProperties}
                >
                  <span className="recent-cd-grooves" />
                  <span className="recent-cd-sheen" />
                  <span className="recent-cd-clamp" />
                  <span className="recent-cd-spindle">
                    <span className="recent-cd-hole" />
                  </span>
                </span>
                <span className="recent-cd-badge">
                  {spinning ? <Pause size={10} /> : <Play size={10} style={{ marginLeft: 1 }} />}
                </span>
              </span>

              <span className="recent-cd-short-name">{track.title}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
});
