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
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div aria-live="polite" className="toast-stack">
      {toasts.map((toast) => {
        const Icon =
          toast.tone === 'success' ? CheckCircle2 : toast.tone === 'error' ? AlertCircle : Info;
        const iconColor =
          toast.tone === 'success'
            ? 'var(--success)'
            : toast.tone === 'error'
              ? 'var(--danger)'
              : 'var(--accent-primary)';

        return (
          <div
            key={toast.id}
            className="glass-strong animate-enter"
            style={{
              borderRadius: 16,
              padding: '11px 13px',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <Icon size={17} style={{ color: iconColor, flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: '0.85rem', lineHeight: 1.25 }}>{toast.title}</div>
              {toast.message && (
                <div
                  style={{
                    fontSize: '0.77rem',
                    color: 'var(--text-secondary)',
                    marginTop: 2,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {toast.message}
                </div>
              )}
            </div>
            <button
              type="button"
              className="btn-icon"
              style={{ width: 26, height: 26 }}
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
