import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Check,
  ChevronDown,
  Download,
  Heart,
  ListMusic,
  Loader2,
  Maximize2,
  Moon,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { RepeatMode, TrackDTO } from '../../shared/types';
import { formatDuration } from '../lib/format';
import { LiveWaves } from './LiveWaves';

interface PlayerBarProps {
  track: TrackDTO | null;
  isPlaying: boolean;
  isBuffering: boolean;
  audioError: string | null;
  analyser: AnalyserNode | null;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  expanded: boolean;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  onToggleFavorite: (track: TrackDTO) => void;
  onToggleQueue: () => void;
  onToggleExpanded: (open: boolean) => void;
  onRetryAudio: () => void;
  onDownload?: (track: TrackDTO) => void;
  isDownloading?: boolean;
  isDownloaded?: boolean;
  recentTracks?: TrackDTO[];
  onPlayTrack?: (track: TrackDTO) => void;
  sleepTimerMode?: 'off' | '15' | '30' | '60' | 'end';
  sleepTimerRemainingMin?: number | null;
  onSetSleepTimer?: (mode: 'off' | '15' | '30' | '60' | 'end') => void;
}

export function PlayerBar({
  track,
  isPlaying,
  isBuffering,
  audioError,
  analyser,
  currentTime,
  duration,
  volume,
  muted,
  shuffle,
  repeat,
  expanded,
  onTogglePlay,
  onSeek,
  onPrev,
  onNext,
  onToggleShuffle,
  onCycleRepeat,
  onVolumeChange,
  onToggleMute,
  onToggleFavorite,
  onToggleQueue,
  onToggleExpanded,
  onRetryAudio,
  onDownload,
  isDownloading = false,
  isDownloaded = false,
  recentTracks = [],
  onPlayTrack,
  sleepTimerMode = 'off',
  sleepTimerRemainingMin = null,
  onSetSleepTimer,
}: PlayerBarProps) {
  const [seekDraft, setSeekDraft] = useState<number | null>(null);
  const [sleepMenuOpen, setSleepMenuOpen] = useState(false);
  const isDraggingSeekRef = useRef(false);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [sheetDragY, setSheetDragY] = useState(0);
  const sheetTouchRef = useRef<{ startY: number; active: boolean }>({ startY: 0, active: false });
  const miniTouchRef = useRef<{ startX: number; startY: number; active: boolean }>({
    startX: 0,
    startY: 0,
    active: false,
  });

  if (!track) return null;

  const effectiveDuration = duration > 0 ? duration : track.durationSec || 0;
  const displayTime = seekDraft !== null ? seekDraft : currentTime;
  const pct = effectiveDuration > 0 ? Math.min(100, Math.max(0, (displayTime / effectiveDuration) * 100)) : 0;
  const seekDisabled = effectiveDuration <= 0;

  // Click-to-seek preview: jump the thumb to the pointer position immediately,
  // then commit on release — no dead zone between click point and old thumb.
  const pointerToTime = (e: ReactPointerEvent<HTMLInputElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return currentTime;
    const fraction = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    return Number((fraction * effectiveDuration).toFixed(2));
  };

  const seekAria = `${formatDuration(displayTime)} of ${formatDuration(effectiveDuration || 0)}`;
  const seekStep = 1;

  const handleSeekPointerDown = (e: ReactPointerEvent<HTMLInputElement>) => {
    if (seekDisabled) return;
    isDraggingSeekRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if unsupported
    }
    setSeekDraft(pointerToTime(e));
  };

  const handleSeekPointerMove = (e: ReactPointerEvent<HTMLInputElement>) => {
    if (!isDraggingSeekRef.current || seekDisabled) return;
    setSeekDraft(pointerToTime(e));
  };

  const handleSeekCommit = () => {
    if (isDraggingSeekRef.current) {
      isDraggingSeekRef.current = false;
      if (seekDraft !== null) onSeek(Math.min(seekDraft, effectiveDuration));
      setSeekDraft(null);
    }
  };

  const handleSeekCancel = () => {
    isDraggingSeekRef.current = false;
    setSeekDraft(null);
  };

  return (
    <>
      {/* Persistent Minimal Glass Mini-Player with Live Waves */}
      <div
        className={`mini-player glass-strong${isPlaying ? ' is-playing' : ''}`}
        onTouchStart={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('button, input, a')) {
            miniTouchRef.current.active = false;
            return;
          }
          const touch = e.touches[0];
          if (!touch) return;
          miniTouchRef.current = { startX: touch.clientX, startY: touch.clientY, active: true };
        }}
        onTouchEnd={(e) => {
          if (!miniTouchRef.current.active) return;
          miniTouchRef.current.active = false;
          const touch = e.changedTouches[0];
          if (!touch) return;
          const dx = touch.clientX - miniTouchRef.current.startX;
          const dy = touch.clientY - miniTouchRef.current.startY;
          const absX = Math.abs(dx);
          const absY = Math.abs(dy);
          // Swipe left/right to skip next/prev; swipe up to open expanded wave player
          if (absX >= 56 && absX > absY * 1.35) {
            if (dx < 0) onNext();
            else onPrev();
          } else if (dy <= -48 && absY > absX * 1.2) {
            onToggleExpanded(true);
          }
        }}
      >
        {/* Edge-integrated progress accent — blends into the glass border */}
        <div className="mini-progress-edge" aria-hidden="true">
          <div className="mini-progress-fill" style={{ transform: `scaleX(${pct / 100})` }} />
          <div className="mini-progress-head" style={{ left: `${pct}%` }} />
        </div>

        <div className="mini-player-grid">
          {/* Left: Live Wave Badge + Song & Artist */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
            <div
              onClick={() => onToggleExpanded(true)}
              className="mini-wave-badge"
              style={{
                width: 42,
                height: 42,
                borderRadius: 12,
                background: 'var(--accent-soft)',
                color: 'var(--accent-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                cursor: 'pointer',
              }}
              title="Open wave player"
            >
              <LiveWaves isPlaying={isPlaying} analyser={analyser} bars={5} height={18} barWidth={3} gap={2} />
            </div>

            <div
              key={track.id}
              className="mini-track-info"
              onClick={() => onToggleExpanded(true)}
            >
              <div
                className="mini-track-title"
                style={{
                  fontWeight: 600,
                  fontSize: '0.9rem',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {track.title}
              </div>
              <div
                className="mini-track-artist"
                style={{
                  fontSize: '0.77rem',
                  color: 'var(--text-secondary)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {audioError ? (
                  <span style={{ color: 'var(--danger)' }}>Stream interrupted</span>
                ) : isBuffering ? (
                  'Buffering...'
                ) : (
                  track.artist
                )}
              </div>
            </div>

            <button
              type="button"
              className="btn-icon hide-on-mobile mini-fav-btn"
              style={{ color: track.isFavorited ? 'var(--accent-primary)' : 'var(--text-secondary)' }}
              onClick={() => onToggleFavorite(track)}
              aria-label="Favorite active track"
              title="Favorite (L)"
            >
              <Heart size={16} fill={track.isFavorited ? 'currentColor' : 'none'} />
            </button>
          </div>

          {/* Center: Controls & Scrub */}
          <div className="mini-player-center">
            <div className="mini-player-controls">
              <button
                type="button"
                className="btn-icon show-on-mobile-inline"
                style={{ color: track.isFavorited ? 'var(--accent-primary)' : 'var(--text-secondary)' }}
                onClick={() => onToggleFavorite(track)}
                aria-label="Favorite active track"
              >
                <Heart size={17} fill={track.isFavorited ? 'currentColor' : 'none'} />
              </button>
              <button
                type="button"
                className="btn-icon hide-on-mobile mini-shuffle"
                onClick={onToggleShuffle}
                style={{ color: shuffle ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                aria-label="Toggle shuffle"
              >
                <Shuffle size={15} />
              </button>
              <button type="button" className="btn-icon hide-on-mobile mini-skip-prev" onClick={onPrev} aria-label="Previous">
                <SkipBack size={17} />
              </button>
              {audioError ? (
                <button type="button" className="btn btn-primary" style={{ padding: '7px 13px' }} onClick={onRetryAudio}>
                  <RefreshCw size={15} /> Retry
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary mini-play-btn"
                  style={{ width: 40, height: 40, padding: 0 }}
                  onClick={onTogglePlay}
                  aria-label={isBuffering ? 'Buffering — tap to pause' : isPlaying ? 'Pause' : 'Play'}
                >
                  {isBuffering ? (
                    <Loader2 size={16} className="spin-icon" />
                  ) : isPlaying ? (
                    <Pause size={17} />
                  ) : (
                    <Play size={17} style={{ marginLeft: 2 }} />
                  )}
                </button>
              )}
              <button type="button" className="btn-icon mini-skip-next" onClick={onNext} aria-label="Next">
                <SkipForward size={17} />
              </button>
              <button
                type="button"
                className="btn-icon hide-on-mobile mini-repeat"
                onClick={onCycleRepeat}
                style={{ color: repeat !== 'off' ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                aria-label="Cycle repeat"
              >
                {repeat === 'one' ? <Repeat1 size={15} /> : <Repeat size={15} />}
              </button>
            </div>

            <div
              className="hide-on-mobile mini-seek-row"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                width: 'min(340px, 32vw)',
              }}
            >
              <span className="tabular" style={{ fontSize: '0.71rem', color: 'var(--text-muted)' }}>
                {formatDuration(displayTime)}
              </span>
              <input
                type="range"
                className="dune-range"
                min={0}
                max={Math.max(1, effectiveDuration)}
                step={seekStep}
                value={Math.min(displayTime, Math.max(1, effectiveDuration))}
                disabled={seekDisabled}
                onPointerDown={handleSeekPointerDown}
                onPointerMove={handleSeekPointerMove}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (isDraggingSeekRef.current) {
                    setSeekDraft(val);
                  } else {
                    setSeekDraft(null);
                    onSeek(Math.min(val, effectiveDuration));
                  }
                }}
                onPointerUp={handleSeekCommit}
                onPointerCancel={handleSeekCancel}
                style={{ flex: 1, '--progress': `${pct}%` } as CSSProperties}
                aria-label="Seek position"
                aria-valuetext={seekAria}
              />
              <span className="tabular" style={{ fontSize: '0.71rem', color: 'var(--text-muted)' }}>
                {formatDuration(effectiveDuration)}
              </span>
            </div>
          </div>

          {/* Right: Volume, Queue & Expand */}
          <div className="hide-on-mobile" style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4 }}>
            <button
              type="button"
              className="btn-icon"
              onClick={onToggleMute}
              aria-label={muted ? 'Unmute' : 'Mute'}
            >
              {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
            <input
              type="range"
              className="dune-range hide-on-mobile"
              min={0}
              max={1}
              step={0.01}
              value={muted ? 0 : volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              style={{
                width: 78,
                '--progress': `${(muted ? 0 : volume) * 100}%`,
              } as CSSProperties}
              aria-label="Volume"
              aria-valuetext={`${Math.round((muted ? 0 : volume) * 100)} percent`}
            />
            {onDownload && (
              <button
                type="button"
                className="btn-icon"
                onClick={() => onDownload(track)}
                disabled={isDownloading}
                aria-label={isDownloaded ? 'Re-download track' : 'Download for offline'}
                title={isDownloaded ? 'Saved offline' : 'Download'}
                style={{ color: isDownloaded ? 'var(--accent-primary)' : undefined }}
              >
                {isDownloading ? (
                  <Loader2 size={15} className="spin-icon" />
                ) : isDownloaded ? (
                  <Check size={16} />
                ) : (
                  <Download size={16} />
                )}
              </button>
            )}
            <button
              type="button"
              className="btn-icon"
              onClick={onToggleQueue}
              aria-label="Open queue"
              title="Queue (Q)"
            >
              <ListMusic size={17} />
            </button>
            <button
              type="button"
              className="btn-icon"
              onClick={() => onToggleExpanded(true)}
              aria-label="Expand player"
              title="Full Player (F)"
            >
              <Maximize2 size={15} />
            </button>
          </div>
        </div>
      </div>

      {/* Expandable Full-Screen Minimal Wave Player */}
      {expanded && (
        <div
          ref={sheetRef}
          className="animate-enter expanded-player-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="Now playing"
          onTouchStart={(e) => {
            if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
            if (sheetRef.current && sheetRef.current.scrollTop <= 0) {
              sheetTouchRef.current = { startY: e.touches[0].clientY, active: true };
            }
          }}
          onTouchMove={(e) => {
            if (!sheetTouchRef.current.active) return;
            const dy = e.touches[0].clientY - sheetTouchRef.current.startY;
            if (dy > 0) setSheetDragY(Math.min(220, dy));
          }}
          onTouchEnd={() => {
            if (!sheetTouchRef.current.active) return;
            sheetTouchRef.current.active = false;
            if (sheetDragY > 90) {
              setSheetDragY(0);
              onToggleExpanded(false);
            } else {
              setSheetDragY(0);
            }
          }}
          onTouchCancel={() => {
            sheetTouchRef.current.active = false;
            setSheetDragY(0);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 65,
            height: '100dvh',
            background: 'var(--bg-canvas)',
            display: 'flex',
            flexDirection: 'column',
            padding: 'calc(16px + env(safe-area-inset-top)) 18px calc(24px + env(safe-area-inset-bottom))',
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            transform: sheetDragY > 0 ? `translateY(${sheetDragY}px)` : undefined,
            transition: sheetDragY > 0 ? 'none' : 'transform 220ms var(--ease-dune)',
          }}
        >
          <div className="expanded-player-drag-hint" aria-hidden="true" />
          <div
            style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              background: 'radial-gradient(circle at 50% 30%, rgba(212,138,78,0.22) 0%, transparent 60%)',
            }}
          />

          <div
            style={{
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              maxWidth: 880,
              width: '100%',
              margin: '0 auto',
            }}
          >
            <button className="btn-glass btn" onClick={() => onToggleExpanded(false)}>
              <ChevronDown size={17} /> Minimize
            </button>
            <button className="btn-glass btn" onClick={onToggleQueue}>
              <ListMusic size={16} /> Queue
            </button>
          </div>

          <div className="expanded-player-body">
            {/* Live Spectrum Visualizer Card */}
            <div
              className="glass-strong"
              style={{
                position: 'relative',
                width: '100%',
                height: 'clamp(155px, 28dvh, 220px)',
                borderRadius: 28,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '0 18px',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  width: 240,
                  height: 240,
                  borderRadius: '50%',
                  background: 'radial-gradient(circle, rgba(212,138,78,0.28) 0%, transparent 70%)',
                  pointerEvents: 'none',
                  transform: isPlaying ? 'scale(1.15)' : 'scale(0.9)',
                  transition: 'transform 340ms var(--ease-dune)',
                }}
              />
              <LiveWaves
                isPlaying={isPlaying}
                analyser={analyser}
                variant="spectrum"
                bars={34}
                height={130}
                barWidth={5}
                gap={5}
              />
            </div>

            <div className="expanded-track-row">
              <div className="expanded-track-meta">
                <div className="expanded-meta-pills">
                  <span className="expanded-meta-pill">{track.genre}</span>
                  {track.mood && <span className="expanded-meta-pill is-subtle">{track.mood}</span>}
                </div>
                <h2 className="font-display expanded-track-title" title={track.title}>
                  {track.title}
                </h2>
                <div className="expanded-track-artist" title={track.artist}>
                  {track.artist}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                {onDownload && (
                  <button
                    type="button"
                    className="btn-icon"
                    style={{
                      width: 44,
                      height: 44,
                      color: isDownloaded ? 'var(--accent-primary)' : 'var(--text-secondary)',
                      background: 'var(--bg-surface-elevated)',
                    }}
                    onClick={() => onDownload(track)}
                    disabled={isDownloading}
                    aria-label={isDownloaded ? 'Saved offline — click to re-download' : 'Download for offline'}
                    title={isDownloaded ? 'Saved offline' : 'Download'}
                  >
                    {isDownloading ? (
                      <Loader2 size={19} className="spin-icon" />
                    ) : isDownloaded ? (
                      <Check size={20} />
                    ) : (
                      <Download size={20} />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  className="btn-icon"
                  style={{
                    width: 44,
                    height: 44,
                    color: track.isFavorited ? 'var(--accent-primary)' : 'var(--text-secondary)',
                    background: 'var(--bg-surface-elevated)',
                  }}
                  onClick={() => onToggleFavorite(track)}
                  aria-label="Favorite track"
                >
                  <Heart size={21} fill={track.isFavorited ? 'currentColor' : 'none'} />
                </button>
              </div>
            </div>

            <div style={{ width: '100%' }}>
              <input
                type="range"
                className="dune-range"
                min={0}
                max={Math.max(1, effectiveDuration)}
                step={seekStep}
                value={Math.min(displayTime, Math.max(1, effectiveDuration))}
                disabled={seekDisabled}
                onPointerDown={handleSeekPointerDown}
                onPointerMove={handleSeekPointerMove}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (isDraggingSeekRef.current) {
                    setSeekDraft(val);
                  } else {
                    setSeekDraft(null);
                    onSeek(Math.min(val, effectiveDuration));
                  }
                }}
                onPointerUp={handleSeekCommit}
                onPointerCancel={handleSeekCancel}
                style={{ width: '100%', '--progress': `${pct}%` } as CSSProperties}
                aria-label="Seek position"
                aria-valuetext={seekAria}
              />
              <div
                className="tabular"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: '0.78rem',
                  color: 'var(--text-secondary)',
                  marginTop: 6,
                }}
              >
                <span>{formatDuration(displayTime)}</span>
                <span>{formatDuration(effectiveDuration)}</span>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 18 }}>
              <button
                type="button"
                className="btn-icon"
                onClick={onToggleShuffle}
                aria-label="Toggle shuffle"
                style={{ color: shuffle ? 'var(--accent-primary)' : 'var(--text-muted)' }}
              >
                <Shuffle size={20} />
              </button>
              <button type="button" className="btn-icon" style={{ width: 44, height: 44 }} onClick={onPrev} aria-label="Previous track">
                <SkipBack size={22} />
              </button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: 62, height: 62, padding: 0 }}
                onClick={onTogglePlay}
                aria-label={isBuffering ? 'Buffering — tap to pause' : isPlaying ? 'Pause' : 'Play'}
              >
                {isBuffering ? (
                  <Loader2 size={22} className="spin-icon" />
                ) : isPlaying ? (
                  <Pause size={25} />
                ) : (
                  <Play size={25} style={{ marginLeft: 3 }} />
                )}
              </button>
              <button type="button" className="btn-icon" style={{ width: 44, height: 44 }} onClick={onNext} aria-label="Next track">
                <SkipForward size={22} />
              </button>
              <button
                type="button"
                className="btn-icon"
                onClick={onCycleRepeat}
                aria-label="Cycle repeat"
                style={{ color: repeat !== 'off' ? 'var(--accent-primary)' : 'var(--text-muted)' }}
              >
                {repeat === 'one' ? <Repeat1 size={20} /> : <Repeat size={20} />}
              </button>
            </div>

            {/* Volume Control Row */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, width: 'min(260px, 72%)' }}>
              <button
                type="button"
                className="btn-icon"
                style={{ width: 34, height: 34 }}
                onClick={onToggleMute}
                aria-label={muted ? 'Unmute' : 'Mute'}
              >
                {muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
              </button>
              <input
                type="range"
                className="dune-range"
                min={0}
                max={1}
                step={0.01}
                value={muted ? 0 : volume}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                style={{
                  flex: 1,
                  '--progress': `${(muted ? 0 : volume) * 100}%`,
                } as CSSProperties}
                aria-label="Full player volume"
                aria-valuetext={`${Math.round((muted ? 0 : volume) * 100)} percent`}
              />
            </div>

            {/* Sleep Timer Row */}
            {onSetSleepTimer && (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-glass"
                  style={{
                    padding: '6px 14px',
                    fontSize: '0.76rem',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    color: sleepTimerMode !== 'off' ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  }}
                  onClick={() => setSleepMenuOpen((o) => !o)}
                  aria-expanded={sleepMenuOpen}
                  aria-label="Sleep timer"
                >
                  <Moon size={13} />
                  {sleepTimerMode === 'off'
                    ? 'Sleep timer'
                    : sleepTimerMode === 'end'
                      ? 'Sleep: End of track'
                      : `Sleep: ${sleepTimerRemainingMin ?? sleepTimerMode}m left`}
                </button>
                {sleepMenuOpen && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 6 }}>
                    {(
                      [
                        ['off', 'Off'],
                        ['15', '15m'],
                        ['30', '30m'],
                        ['60', '60m'],
                        ['end', 'End'],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        className={`genre-pill ${sleepTimerMode === val ? 'active' : ''}`}
                        style={{ padding: '5px 12px', fontSize: '0.74rem' }}
                        onClick={() => {
                          onSetSleepTimer(val);
                          setSleepMenuOpen(false);
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

          </div>
        </div>
      )}
    </>
  );
}
