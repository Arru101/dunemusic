import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  title: string;
  message?: string;
  tone: 'success' | 'error' | 'info';
}

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
  /** Fired when a toast's own (hover-pausable) lifetime elapses. */
  onExpire: (id: string) => void;
}

// Tone-based lifetimes — quiet confirmations leave fast, failures stay readable.
const LIFETIME_MS: Record<ToastItem['tone'], number> = {
  success: 2600,
  info: 3400,
  error: 5200,
};

function ToastCard({
  toast,
  onDismiss,
  onExpire,
}: {
  toast: ToastItem;
  onDismiss: (id: string) => void;
  onExpire: (id: string) => void;
}) {
  const [paused, setPaused] = useState(false);
  const elapsedRef = useRef(0);
  const startedAtRef = useRef(Date.now());
  const expiryRef = useRef<number | null>(null);

  useEffect(() => {
    if (paused) {
      // Freeze the countdown while hovered
      elapsedRef.current += Date.now() - startedAtRef.current;
      if (expiryRef.current !== null) window.clearTimeout(expiryRef.current);
      expiryRef.current = null;
      return;
    }

    startedAtRef.current = Date.now();
    const remaining = LIFETIME_MS[toast.tone] - elapsedRef.current;
    if (remaining <= 0) {
      onExpire(toast.id);
      return;
    }
    expiryRef.current = window.setTimeout(() => onExpire(toast.id), remaining);

    return () => {
      if (expiryRef.current !== null) {
        elapsedRef.current += Date.now() - startedAtRef.current;
        window.clearTimeout(expiryRef.current);
        expiryRef.current = null;
      }
    };
  }, [paused, toast.id, toast.tone, toast.title, toast.message, onExpire]);

  const Icon = toast.tone === 'success' ? CheckCircle2 : toast.tone === 'error' ? AlertCircle : Info;
  const railColor =
    toast.tone === 'success' ? '#4C9A62' : toast.tone === 'error' ? 'var(--danger)' : 'var(--accent-primary)';
  const iconColor = railColor;

  return (
    <div
      className="toast-card"
      role="status"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className="toast-rail" style={{ background: railColor }} aria-hidden="true" />
      <Icon size={15} style={{ color: iconColor, flexShrink: 0 }} strokeWidth={2.1} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="toast-title">{toast.title}</div>
        {toast.message && <div className="toast-message">{toast.message}</div>}
      </div>
      <button
        type="button"
        className="btn-icon toast-close"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss notification"
        tabIndex={-1}
      >
        <X size={12} />
      </button>
    </div>
  );
}

export function ToastContainer({ toasts, onDismiss, onExpire }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div aria-live="polite" className="toast-stack">
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} onDismiss={onDismiss} onExpire={onExpire} />
      ))}
    </div>
  );
}
