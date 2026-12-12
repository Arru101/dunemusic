import { useId } from 'react';

interface DuneLogoProps {
  size?: number;
  className?: string;
}

/**
 * Minimal architectural brand mark: sculpted desert dune curves forming a subtle acoustic wave.
 */
export function DuneLogo({ size = 36, className }: DuneLogoProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `duneBg_${uid}`;
  const crestId = `duneCrest_${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bgId} x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#C86A32" />
          <stop offset="55%" stopColor="#B85D28" />
          <stop offset="100%" stopColor="#8F4117" />
        </linearGradient>
        <linearGradient id={crestId} x1="8" y1="16" x2="32" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFF8EE" stopOpacity="0.96" />
          <stop offset="100%" stopColor="#F5DEC0" stopOpacity="0.72" />
        </linearGradient>
      </defs>

      <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${bgId})`} />
      <rect
        x="2.5"
        y="2.5"
        width="35"
        height="35"
        rx="10.5"
        stroke="rgba(255, 248, 238, 0.28)"
        strokeWidth="1"
      />

      {/* Minimal solar dot */}
      <circle cx="27.5" cy="12.5" r="2.6" fill="#FFF8EE" fillOpacity="0.92" />

      {/* Sculpted primary dune / acoustic wave */}
      <path
        d="M7.5 24.5C11.8 18.2 16.5 18.2 20.5 22.8C24.2 27.1 28.4 26.2 32.5 21.5"
        stroke={`url(#${crestId})`}
        strokeWidth="2.4"
        strokeLinecap="round"
      />

      {/* Subtle secondary horizon wave */}
      <path
        d="M9.5 29.2C14.2 25.8 19.2 26.2 23.6 28.5C26.7 30.1 29.6 29.6 31.8 28.2"
        stroke="#FFF8EE"
        strokeOpacity="0.48"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}
