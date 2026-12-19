import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldAlert, ShieldCheck, Timer, Volume2, VolumeX, X } from 'lucide-react';
import type { LockPublicState } from '../../shared/types';
import { api } from '../lib/api';
import { DuneLogo } from './DuneLogo';

interface GlobalLockOverlayProps {
  lock: LockPublicState;
  isPlaying: boolean;
  onUnlocked: (nextLock: LockPublicState) => void;
}

export function GlobalLockOverlay({ lock, isPlaying, onUnlocked }: GlobalLockOverlayProps) {
  const [passcode, setPasscode] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);

  // Focus trap — keep keyboard focus inside the overlay
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab' || !formRef.current) return;
    const focusable = Array.from(
      formRef.current.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
        'input,button,select,textarea,[tabindex]:not([tabindex="-1"])'
      )
    ).filter((el) => !el.disabled);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first) { e.preventDefault(); last.focus(); }
    } else {
      if (document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };

  useEffect(() => {
    const update = () => {
      if (lock.lockedUntil > Date.now()) {
        setCooldownLeft(Math.ceil((lock.lockedUntil - Date.now()) / 1000));
      } else {
        setCooldownLeft(0);
      }
    };
    update();
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
  }, [lock.lockedUntil]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!passcode.trim() || cooldownLeft > 0) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.unlockScope('global', passcode.trim());
      setPasscode('');
      onUnlocked(res.lock);
    } catch (err) {
      const e2 = err as Error & { lockedUntil?: number; retryAfterSec?: number };
      setError(e2.message);
      if (e2.retryAfterSec) setCooldownLeft(e2.retryAfterSec);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 80,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
        background: 'rgba(22, 18, 15, 0.45)',
        backdropFilter: 'blur(26px) saturate(140%)',
        WebkitBackdropFilter: 'blur(26px) saturate(140%)',
      }}
    >
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        onKeyDown={handleKeyDown}
        className="glass-strong animate-enter"
        role="dialog"
        aria-modal="true"
        aria-label="Access locked — enter password to continue"
        style={{
          width: '100%',
          maxWidth: 410,
          borderRadius: 28,
          padding: '32px 28px',
          textAlign: 'center',
        }}
      >
        <div
          style={{
            position: 'relative',
            width: 56,
            height: 56,
            margin: '0 auto 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <DuneLogo size={52} isPlaying={isPlaying} />
          <span
            style={{
              position: 'absolute',
              right: -4,
              bottom: -4,
              width: 22,
              height: 22,
              borderRadius: '50%',
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-sand)',
              color: 'var(--accent-primary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: 'var(--shadow-soft)',
            }}
          >
            <Lock size={12} />
          </span>
        </div>
        <h1 className="font-display" style={{ margin: 0, fontSize: '1.65rem' }}>
          Access Locked
        </h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', margin: '8px 0 20px' }}>
          Enter password to unlock.
        </p>

        <div style={{ position: 'relative', marginBottom: 14 }}>
          <input
            type={showPass ? 'text' : 'password'}
            autoFocus
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="Password..."
            className="input-dune"
            style={{
              textAlign: 'center',
              fontSize: '1.05rem',
              letterSpacing: showPass ? '0.06em' : '0.18em',
              paddingLeft: 40,
              paddingRight: 40,
            }}
            disabled={cooldownLeft > 0 || busy}
          />
          <button
            type="button"
            className="btn-icon"
            onClick={() => setShowPass((s) => !s)}
            aria-label={showPass ? 'Hide password' : 'Show password'}
            style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', width: 32, height: 32 }}
          >
            {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>

        {error && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              color: 'var(--danger)',
              fontSize: '0.82rem',
              marginBottom: 12,
            }}
          >
            <ShieldAlert size={15} />
            <span>{error}</span>
          </div>
        )}

        {cooldownLeft > 0 && (
          <div
            className="tabular"
            style={{
              fontSize: '0.85rem',
              color: 'var(--accent-primary)',
              marginBottom: 12,
              fontWeight: 600,
            }}
          >
            Cooldown active: {cooldownLeft}s remaining
          </div>
        )}

        <button
          type="submit"
          className="btn btn-primary"
          style={{ width: '100%', padding: '12px 18px' }}
          disabled={busy || cooldownLeft > 0 || !passcode.trim()}
        >
          <KeyRound size={17} />
          {busy ? 'Verifying...' : 'Unlock Dune Music'}
        </button>

        <div
          style={{
            marginTop: 18,
            fontSize: '0.78rem',
            color: 'var(--text-muted)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
          }}
        >
          {lock.pauseOnLock ? <VolumeX size={14} /> : <Volume2 size={14} />}
          <span>
            {lock.pauseOnLock
              ? 'Playback safely paused while locked'
              : isPlaying
                ? 'Background audio continues safely'
                : 'Audio playback permitted while locked'}
          </span>
        </div>
      </form>
    </div>
  );
}

interface GlobalLockSettingsModalProps {
  lock: LockPublicState;
  onClose: () => void;
  onUpdated: (lock: LockPublicState) => void;
  onLockNow: () => void;
  onToast: (title: string, message?: string, tone?: 'success' | 'error' | 'info') => void;
}

export function GlobalLockSettingsModal({
  lock,
  onClose,
  onUpdated,
  onLockNow,
  onToast,
}: GlobalLockSettingsModalProps) {
  const [enabled, setEnabled] = useState(lock.enabled);
  const [newPasscode, setNewPasscode] = useState('');
  const [autoLockMinutes, setAutoLockMinutes] = useState(lock.autoLockMinutes);
  const [pauseOnLock, setPauseOnLock] = useState(lock.pauseOnLock);
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.configureLock('global', {
        enabled,
        newPasscode: newPasscode.trim() || undefined,
        autoLockMinutes,
        pauseOnLock,
      });
      onUpdated(res.lock);
      onToast('Global Lock updated', enabled ? 'Global Lock protection is active.' : 'Global Lock disabled.', 'success');
      onClose();
    } catch (err) {
      onToast('Could not update Global Lock', (err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
    >
      <div
        className="glass-strong animate-enter modal-sheet"
        style={{ maxWidth: 440 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <ShieldCheck size={20} style={{ color: 'var(--accent-primary)' }} />
            <h2 className="font-display" style={{ margin: 0, fontSize: '1.25rem' }}>
              Global Lock Controls
            </h2>
          </div>
          <button className="btn-icon" onClick={onClose} aria-label="Close Global Lock modal">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '12px 14px',
              borderRadius: 14,
              background: 'var(--bg-surface-elevated)',
              border: '1px solid var(--border-sand)',
              cursor: 'pointer',
            }}
          >
            <div>
              <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>Enable Global App Lock</div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                Require passcode on launch or inactivity
              </div>
            </div>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              style={{ width: 18, height: 18, accentColor: 'var(--accent-primary)' }}
            />
          </label>

          <div>
            <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: 6 }}>
              Set New Password (4–32 chars, optional)
            </label>
            <input
              type="password"
              value={newPasscode}
              onChange={(e) => setNewPasscode(e.target.value)}
              placeholder="Leave blank to keep current"
              className="input-dune"
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  marginBottom: 6,
                }}
              >
                <Timer size={14} /> Auto-Lock Timer
              </label>
              <select
                className="select-dune"
                value={autoLockMinutes}
                onChange={(e) => setAutoLockMinutes(Number(e.target.value))}
              >
                <option value={0}>Manual only</option>
                <option value={1}>1 minute idle</option>
                <option value={5}>5 minutes idle</option>
                <option value={15}>15 minutes idle</option>
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: 6 }}>
                Playback Behavior
              </label>
              <select
                className="select-dune"
                value={pauseOnLock ? 'pause' : 'continue'}
                onChange={(e) => setPauseOnLock(e.target.value === 'pause')}
              >
                <option value="pause">Pause on lock</option>
                <option value="continue">Keep playing</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
            <button
              type="button"
              className="btn btn-glass"
              style={{ flex: 1 }}
              onClick={() => {
                onLockNow();
                onClose();
              }}
            >
              <Lock size={15} /> Lock Now
            </button>
            <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={saving}>
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
