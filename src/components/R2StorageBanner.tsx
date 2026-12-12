import { useState } from 'react';
import { AlertTriangle, X, ExternalLink } from 'lucide-react';

// R2 free tier limits
const R2_FREE_STORAGE_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB
const WARN_THRESHOLD = 0.70;  // 70% — yellow warning
const CRIT_THRESHOLD = 0.90;  // 90% — red critical

interface R2StorageBannerProps {
  totalStorageBytes: number;
}

function fmt(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(0)} KB`;
}

export function R2StorageBanner({ totalStorageBytes }: R2StorageBannerProps) {
  const [dismissed, setDismissed] = useState(false);

  const ratio = totalStorageBytes / R2_FREE_STORAGE_BYTES;
  const isCritical = ratio >= CRIT_THRESHOLD;
  const isWarning = ratio >= WARN_THRESHOLD;

  if (!isWarning || dismissed) return null;

  const pct = Math.min(100, Math.round(ratio * 100));
  const used = fmt(totalStorageBytes);
  const free = fmt(R2_FREE_STORAGE_BYTES);

  const accent = isCritical ? 'var(--danger)' : '#D48A4E';
  const bg = isCritical
    ? 'rgba(200, 60, 60, 0.10)'
    : 'rgba(212, 138, 78, 0.10)';

  return (
    <div
      style={{
        margin: '0 0 14px 0',
        borderRadius: 14,
        border: `1px solid ${accent}`,
        background: bg,
        padding: '12px 14px',
        display: 'flex',
        alignItems: 'flex-start',
        gap: 12,
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
      }}
    >
      <AlertTriangle
        size={18}
        style={{ color: accent, flexShrink: 0, marginTop: 1 }}
      />

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: '0.88rem', color: accent, marginBottom: 3 }}>
          {isCritical
            ? `R2 Storage Critical — ${pct}% used`
            : `R2 Storage Warning — ${pct}% used`}
        </div>

        {/* Progress bar */}
        <div
          style={{
            height: 5,
            borderRadius: 99,
            background: 'var(--border-sand)',
            marginBottom: 6,
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              height: '100%',
              width: `${pct}%`,
              borderRadius: 99,
              background: accent,
              transition: 'width 0.4s ease',
            }}
          />
        </div>

        <div style={{ fontSize: '0.80rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          {used} of {free} free tier used.{' '}
          {isCritical
            ? 'Delete unused tracks or upgrade to avoid upload failures.'
            : 'Consider deleting unused tracks to stay within the free tier.'}
          {' '}
          <a
            href="https://developers.cloudflare.com/r2/pricing/"
            target="_blank"
            rel="noopener noreferrer"
            style={{
              color: accent,
              textDecoration: 'underline',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 3,
            }}
          >
            R2 pricing <ExternalLink size={11} />
          </a>
        </div>
      </div>

      <button
        type="button"
        className="btn-icon"
        onClick={() => setDismissed(true)}
        aria-label="Dismiss storage warning"
        style={{ flexShrink: 0, width: 26, height: 26 }}
      >
        <X size={14} />
      </button>
    </div>
  );
}
