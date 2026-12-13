import { useState } from 'react';
import { AlertTriangle, X, ExternalLink } from 'lucide-react';
import type { R2OpCounters } from '../../shared/types';

// R2 free tier monthly limits
const R2_FREE_STORAGE_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB
const R2_FREE_CLASS_A = 1_000_000;                       // 1M writes/month
const R2_FREE_CLASS_B = 10_000_000;                      // 10M reads/month

const WARN = 0.70; // 70% — yellow
const CRIT = 0.90; // 90% — red

interface Props {
  totalStorageBytes: number;
  r2Ops: R2OpCounters;
}

function fmtBytes(b: number): string {
  if (b >= 1024 * 1024 * 1024) return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  return `${(b / 1024).toFixed(0)} KB`;
}

function fmtOps(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

interface Metric {
  label: string;
  used: number;
  free: number;
  formatUsed: (n: number) => string;
  formatFree: (n: number) => string;
  tip: string;
}

function MetricRow({ label, used, free, formatUsed, formatFree, tip }: Metric) {
  const ratio = used / free;
  const pct = Math.min(100, Math.round(ratio * 100));
  const isCrit = ratio >= CRIT;
  const isWarn = ratio >= WARN;
  if (!isWarn) return null;

  const accent = isCrit ? 'var(--danger)' : '#D48A4E';

  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 3 }}>
        <span style={{ fontWeight: 600, fontSize: '0.82rem', color: accent }}>
          {label} — {pct}%
        </span>
        <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
          {formatUsed(used)} / {formatFree(free)}
        </span>
      </div>
      <div style={{ height: 5, borderRadius: 99, background: 'var(--border-sand)', overflow: 'hidden' }}>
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
      <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: 3 }}>{tip}</div>
    </div>
  );
}

export function R2StorageBanner({ totalStorageBytes, r2Ops }: Props) {
  const [dismissed, setDismissed] = useState(false);

  const storageRatio = totalStorageBytes / R2_FREE_STORAGE_BYTES;
  const classARatio = r2Ops.classA / R2_FREE_CLASS_A;
  const classBRatio = r2Ops.classB / R2_FREE_CLASS_B;

  const anyWarning =
    storageRatio >= WARN || classARatio >= WARN || classBRatio >= WARN;

  if (!anyWarning || dismissed) return null;

  const anyCrit = storageRatio >= CRIT || classARatio >= CRIT || classBRatio >= CRIT;
  const accent = anyCrit ? 'var(--danger)' : '#D48A4E';
  const bg = anyCrit ? 'rgba(200,60,60,0.10)' : 'rgba(212,138,78,0.10)';

  const monthLabel = r2Ops.month
    ? new Date(`${r2Ops.month}-01`).toLocaleString('default', { month: 'long', year: 'numeric' })
    : 'this month';

  return (
    <div
      style={{
        margin: '0 0 14px 0',
        borderRadius: 14,
        border: `1px solid ${accent}`,
        background: bg,
        padding: '12px 14px',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 10 }}>
        <AlertTriangle size={17} style={{ color: accent, flexShrink: 0, marginTop: 1 }} />
        <div style={{ flex: 1, fontWeight: 700, fontSize: '0.88rem', color: accent }}>
          {anyCrit ? 'R2 Free Tier Critical' : 'R2 Free Tier Warning'} — {monthLabel}
        </div>
        <button
          type="button"
          className="btn-icon"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss R2 warning"
          style={{ flexShrink: 0, width: 26, height: 26 }}
        >
          <X size={14} />
        </button>
      </div>

      <MetricRow
        label="Storage"
        used={totalStorageBytes}
        free={R2_FREE_STORAGE_BYTES}
        formatUsed={fmtBytes}
        formatFree={fmtBytes}
        tip="Delete unused tracks to free space. Free tier: 10 GB/month."
      />
      <MetricRow
        label="Class A Ops (writes)"
        used={r2Ops.classA}
        free={R2_FREE_CLASS_A}
        formatUsed={fmtOps}
        formatFree={fmtOps}
        tip="Each track upload = 1 Class A op. Free tier: 1M/month."
      />
      <MetricRow
        label="Class B Ops (reads/streams)"
        used={r2Ops.classB}
        free={R2_FREE_CLASS_B}
        formatUsed={fmtOps}
        formatFree={fmtOps}
        tip="Each audio stream chunk = 1 Class B op. Free tier: 10M/month."
      />

      <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: 4 }}>
        Counters reset on the 1st of each month.{' '}
        <a
          href="https://developers.cloudflare.com/r2/pricing/"
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: accent, textDecoration: 'underline', display: 'inline-flex', alignItems: 'center', gap: 3 }}
        >
          R2 pricing <ExternalLink size={11} />
        </a>
      </div>
    </div>
  );
}
