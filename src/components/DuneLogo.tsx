import { useId } from 'react';

interface DuneLogoProps {
  size?: number;
  className?: string;
}

/**
 * Minimal architectural "D" monogram: sculpted copper badge with a precision geometric
 * letter "D" and subtle inner acoustic bar detail.
 */
export function DuneLogo({ size = 36, className }: DuneLogoProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `duneBg_${uid}`;
  const glowId = `duneGlow_${uid}`;
  const letterId = `duneLetter_${uid}`;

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
        <linearGradient id={bgId} x1="3" y1="3" x2="37" y2="37" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#D48A4E" />
          <stop offset="52%" stopColor="#B85D28" />
          <stop offset="100%" stopColor="#7C3612" />
        </linearGradient>
        <radialGradient id={glowId} cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(12 10) rotate(45) scale(26)">
          <stop offset="0%" stopColor="#FFF8EE" stopOpacity="0.24" />
          <stop offset="100%" stopColor="#FFF8EE" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={letterId} x1="12" y1="10" x2="30" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFDF9" />
          <stop offset="65%" stopColor="#FFF5E6" />
          <stop offset="100%" stopColor="#F0D2AE" />
        </linearGradient>
      </defs>

      {/* Base squircle */}
      <rect x="2" y="2" width="36" height="36" rx="11.5" fill={`url(#${bgId})`} />
      <rect x="2" y="2" width="36" height="36" rx="11.5" fill={`url(#${glowId})`} />

      {/* Specular inner rim */}
      <rect
        x="2.5"
        y="2.5"
        width="35"
        height="35"
        rx="11"
        stroke="rgba(255, 248, 238, 0.34)"
        strokeWidth="1"
      />

      {/* Precision geometric "D" stem */}
      <rect x="11.8" y="10.8" width="3" height="18.4" rx="1.5" fill={`url(#${letterId})`} />

      {/* Architectural "D" curve */}
      <path
        d="M14.2 12.2H20.2C25.5 12.2 29.2 15.4 29.2 20C29.2 24.6 25.5 27.8 20.2 27.8H14.2"
        stroke={`url(#${letterId})`}
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Subtle inner acoustic harmonic detail */}
      <rect x="18.2" y="16.8" width="2.2" height="6.4" rx="1.1" fill="#FFF8EE" fillOpacity="0.82" />
      <rect x="22.1" y="18.2" width="2.2" height="3.6" rx="1.1" fill="#FFF8EE" fillOpacity="0.54" />
    </svg>
  );
}
