import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Pencil,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { PlaylistDTO, TrackDTO } from '../../shared/types';
import { api } from '../lib/api';
import { formatDuration } from '../lib/format';
import { LiveWaves } from './LiveWaves';

interface PlaylistsViewProps {
  playlists: PlaylistDTO[];
  tracks: TrackDTO[];
  currentTrackId: string | null;
  isPlaying: boolean;
  analyser: AnalyserNode | null;
  newPlaylistName: string;
  onNewPlaylistNameChange: (val: string) => void;
  onCreatePlaylist: () => void;
  onUpdatePlaylists: (updater: (prev: PlaylistDTO[]) => PlaylistDTO[]) => void;
  onPlayPlaylist: (tracks: TrackDTO[]) => void;
  onPlayTrack: (track: TrackDTO) => void;
  onNotifyTabs: () => void;
  onToast: (title: string, message?: string, type?: 'info' | 'success' | 'error') => void;
}

export function PlaylistsView({
  playlists,
  tracks,
  currentTrackId,
  isPlaying,
  analyser,
  newPlaylistName,
  onNewPlaylistNameChange,
  onCreatePlaylist,
  onUpdatePlaylists,
  onPlayPlaylist,
  onPlayTrack,
  onNotifyTabs,
  onToast,
}: PlaylistsViewProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  const startRename = (pl: PlaylistDTO) => {
    setEditingId(pl.id);
    setEditingName(pl.name);
  };

  const commitRename = async (pl: PlaylistDTO) => {
    const clean = editingName.trim();
    if (!clean || clean === pl.name) {
      setEditingId(null);
      return;
    }
    const prevName = pl.name;
    setSavingId(pl.id);
    onUpdatePlaylists((prev) =>
      prev.map((p) => (p.id === pl.id ? { ...p, name: clean } : p))
    );
    setEditingId(null);
    try {
      await api.updatePlaylist(pl.id, { name: clean });
      onNotifyTabs();
      onToast('Playlist renamed', clean, 'success');
    } catch (err) {
      onUpdatePlaylists((prev) =>
        prev.map((p) => (p.id === pl.id ? { ...p, name: prevName } : p))
      );
      onToast('Rename failed', (err as Error).message, 'error');
    } finally {
      setSavingId(null);
    }
  };

  const moveTrack = async (pl: PlaylistDTO, fromIdx: number, delta: -1 | 1) => {
    const toIdx = fromIdx + delta;
    if (toIdx < 0 || toIdx >= pl.trackIds.length) return;
    const prevIds = pl.trackIds;
    const nextIds = [...pl.trackIds];
    const [moved] = nextIds.splice(fromIdx, 1);
    nextIds.splice(toIdx, 0, moved);

    onUpdatePlaylists((prev) =>
      prev.map((p) => (p.id === pl.id ? { ...p, trackIds: nextIds } : p))
    );
    try {
      await api.updatePlaylist(pl.id, { trackIds: nextIds });
      onNotifyTabs();
    } catch (err) {
      onUpdatePlaylists((prev) =>
        prev.map((p) => (p.id === pl.id ? { ...p, trackIds: prevIds } : p))
      );
      onToast('Reorder failed', (err as Error).message, 'error');
    }
  };

  const removeTrack = async (pl: PlaylistDTO, trackId: string) => {
    const prevIds = pl.trackIds;
    onUpdatePlaylists((prev) =>
      prev.map((p) =>
        p.id === pl.id ? { ...p, trackIds: p.trackIds.filter((id) => id !== trackId) } : p
      )
    );
    try {
      await api.removeTrackFromPlaylist(pl.id, trackId);
      onNotifyTabs();
    } catch (err) {
      onUpdatePlaylists((prev) =>
        prev.map((p) => (p.id === pl.id ? { ...p, trackIds: prevIds } : p))
      );
      onToast('Remove failed', (err as Error).message, 'error');
    }
  };

  return (
    <div className="animate-enter" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <h1 className="font-display" style={{ margin: 0, fontSize: '1.45rem' }}>
          Playlists
        </h1>
        <div style={{ display: 'flex', gap: 8, width: 'min(340px, 100%)' }}>
          <input
            className="input-dune"
            value={newPlaylistName}
            onChange={(e) => onNewPlaylistNameChange(e.target.value)}
            placeholder="New playlist..."
            onKeyDown={(e) => {
              if (e.key === 'Enter') onCreatePlaylist();
            }}
          />
          <button type="button" className="btn btn-primary" onClick={onCreatePlaylist}>
            <Plus size={15} /> Add
          </button>
        </div>
      </div>

      {playlists.length === 0 ? (
        <div className="glass-panel" style={{ borderRadius: 20, padding: 32, textAlign: 'center' }}>
          <div style={{ color: 'var(--text-secondary)' }}>No playlists yet</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {playlists.map((pl) => {
            const plTracks = pl.trackIds
              .map((id) => tracks.find((t) => t.id === id))
              .filter((t): t is TrackDTO => Boolean(t));
            const isEditing = editingId === pl.id;

            return (
              <div key={pl.id} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  {isEditing ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
                      <input
                        className="input-dune"
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename(pl);
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        autoFocus
                        style={{ padding: '6px 10px', fontSize: '0.92rem' }}
                        aria-label="Rename playlist"
                      />
                      <button
                        type="button"
                        className="btn-icon"
                        style={{ width: 32, height: 32, color: 'var(--accent-primary)' }}
                        onClick={() => commitRename(pl)}
                        disabled={savingId === pl.id}
                        aria-label="Save playlist name"
                      >
                        <Check size={15} />
                      </button>
                      <button
                        type="button"
                        className="btn-icon"
                        style={{ width: 32, height: 32 }}
                        onClick={() => setEditingId(null)}
                        aria-label="Cancel rename"
                      >
                        <X size={15} />
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 }}>
                      <h3
                        className="font-display"
                        style={{
                          margin: 0,
                          fontSize: '1.15rem',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {pl.name}
                      </h3>
                      <span className="tabular" style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                        {plTracks.length}
                      </span>
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                    {plTracks.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ padding: '6px 12px', fontSize: '0.78rem' }}
                        onClick={() => onPlayPlaylist(plTracks)}
                      >
                        <Play size={13} /> Play
                      </button>
                    )}
                    {!isEditing && (
                      <button
                        type="button"
                        className="btn-icon"
                        onClick={() => startRename(pl)}
                        aria-label={`Rename playlist ${pl.name}`}
                        title="Rename playlist"
                      >
                        <Pencil size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-icon"
                      onClick={async () => {
                        try {
                          await api.deletePlaylist(pl.id);
                          onUpdatePlaylists((prev) => prev.filter((p) => p.id !== pl.id));
                          onNotifyTabs();
                          onToast('Playlist deleted', pl.name, 'info');
                        } catch (err) {
                          onToast('Delete failed', (err as Error).message, 'error');
                        }
                      }}
                      aria-label={`Delete playlist ${pl.name}`}
                      title="Delete playlist"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>

                {plTracks.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {plTracks.map((t, idx) => {
                      const active = currentTrackId === t.id;
                      const playingHere = active && isPlaying;
                      return (
                        <div
                          key={t.id}
                          className="surface-card list-player-row"
                          style={{
                            borderRadius: 14,
                            padding: '8px 12px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            border: active ? '1px solid var(--accent-primary)' : undefined,
                          }}
                        >
                          <button
                            type="button"
                            className="btn-icon"
                            style={{ width: 32, height: 32, flexShrink: 0 }}
                            onClick={() => onPlayTrack(t)}
                            aria-label={`${playingHere ? 'Pause' : 'Play'} ${t.title}`}
                          >
                            {playingHere ? (
                              <LiveWaves isPlaying={true} analyser={analyser} bars={3} height={14} barWidth={2.5} gap={2} />
                            ) : (
                              <Play size={14} style={{ marginLeft: 1, color: 'var(--accent-primary)' }} />
                            )}
                          </button>

                          <div
                            role="button"
                            tabIndex={0}
                            style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}
                            onClick={() => onPlayTrack(t)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                onPlayTrack(t);
                              }
                            }}
                          >
                            <div
                              style={{
                                fontWeight: 600,
                                fontSize: '0.88rem',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                color: active ? 'var(--accent-primary)' : 'var(--text-primary)',
                              }}
                            >
                              {t.title}
                            </div>
                            <div
                              style={{
                                fontSize: '0.74rem',
                                color: 'var(--text-secondary)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {t.artist}
                            </div>
                          </div>

                          <span
                            className="tabular"
                            style={{ fontSize: '0.74rem', color: 'var(--text-muted)', flexShrink: 0 }}
                          >
                            {formatDuration(t.durationSec)}
                          </span>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
                            <button
                              type="button"
                              className="btn-icon"
                              style={{ width: 28, height: 28, opacity: idx === 0 ? 0.35 : 1 }}
                              disabled={idx === 0}
                              onClick={() => moveTrack(pl, idx, -1)}
                              aria-label={`Move ${t.title} up`}
                              title="Move up"
                            >
                              <ArrowUp size={13} />
                            </button>
                            <button
                              type="button"
                              className="btn-icon"
                              style={{ width: 28, height: 28, opacity: idx === plTracks.length - 1 ? 0.35 : 1 }}
                              disabled={idx === plTracks.length - 1}
                              onClick={() => moveTrack(pl, idx, 1)}
                              aria-label={`Move ${t.title} down`}
                              title="Move down"
                            >
                              <ArrowDown size={13} />
                            </button>
                            <button
                              type="button"
                              className="btn-icon"
                              style={{ width: 28, height: 28 }}
                              onClick={() => removeTrack(pl, t.id)}
                              aria-label={`Remove ${t.title} from ${pl.name}`}
                              title="Remove from playlist"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
