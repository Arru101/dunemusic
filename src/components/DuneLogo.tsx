import { useId } from 'react';

interface DuneLogoProps {
  size?: number;
  className?: string;
}

/**
 * Luxury sculpted "D" monogram: layered copper-obsidian badge, subtle orbital acoustic ring,
 * floating metallic-ivory "D" ribbon with soft depth shadow, and 3 harmonic soundbars.
 */
export function DuneLogo({ size = 36, className }: DuneLogoProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `duneBg_${uid}`;
  const glowId = `duneGlow_${uid}`;
  const sheenId = `duneSheen_${uid}`;
  const letterId = `duneLetter_${uid}`;
  const accentId = `duneAccent_${uid}`;
  const shadowId = `duneShadow_${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className ? `dune-logo-svg ${className}` : 'dune-logo-svg'}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bgId} x1="3" y1="2" x2="37" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#DF9253" />
          <stop offset="48%" stopColor="#B45622" />
          <stop offset="100%" stopColor="#5C230A" />
        </linearGradient>

        <radialGradient
          id={glowId}
          cx="0"
          cy="0"
          r="1"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(13 9) rotate(48) scale(27)"
        >
          <stop offset="0%" stopColor="#FFF6E8" stopOpacity="0.34" />
          <stop offset="55%" stopColor="#E5A266" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#3B1505" stopOpacity="0" />
        </radialGradient>

        <linearGradient id={sheenId} x1="4" y1="2" x2="26" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>

        <linearGradient id={letterId} x1="11" y1="9" x2="31" y2="31" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="55%" stopColor="#FFF3E0" />
          <stop offset="100%" stopColor="#E7C196" />
        </linearGradient>

        <linearGradient id={accentId} x1="18" y1="15" x2="24" y2="25" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFDF9" />
          <stop offset="100%" stopColor="#F2CE9F" />
        </linearGradient>

        <filter id={shadowId} x="6" y="7" width="29" height="29" filterUnits="userSpaceOnUse">
          <feDropShadow dx="0" dy="1.4" stdDeviation="1.2" floodColor="#361204" floodOpacity="0.45" />
        </filter>
      </defs>

      {/* Rich layered squircle */}
      <rect x="2" y="2" width="36" height="36" rx="11.5" fill={`url(#${bgId})`} />
      <rect x="2" y="2" width="36" height="36" rx="11.5" fill={`url(#${glowId})`} />

      {/* Diagonal glass sheen */}
      <path d="M13.5 2H26.5C32.8 2 38 7.2 38 13.5V16.5C28.5 11.5 17 11.5 2 18.5V13.5C2 7.2 7.2 2 13.5 2Z" fill={`url(#${sheenId})`} />

      {/* Crisp double-bevel inner rim */}
      <rect
        x="2.5"
        y="2.5"
        width="35"
        height="35"
        rx="11"
        stroke="rgba(255, 248, 238, 0.36)"
        strokeWidth="1"
      />

      {/* Subtle orbital acoustic ring */}
      <circle
        cx="20"
        cy="20"
        r="14.2"
        stroke="rgba(255, 244, 228, 0.14)"
        strokeWidth="0.85"
      />

      {/* Sculpted floating "D" monogram */}
      <g filter={`url(#${shadowId})`}>
        {/* Tapered vertical stem with editorial top-gap */}
        <rect x="11.2" y="10.2" width="3.3" height="19.6" rx="1.65" fill={`url(#${letterId})`} />

        {/* Sweeping architectural D-bowl */}
        <path
          d="M14.2 11.7H20.3C26.2 11.7 30.1 15.2 30.1 20C30.1 24.8 26.2 28.3 20.3 28.3H14.2"
          stroke={`url(#${letterId})`}
          strokeWidth="3.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* 3 harmonic acoustic bars inside the "D" */}
        <rect x="17.6" y="17.2" width="2.1" height="5.6" rx="1.05" fill={`url(#${accentId})`} fillOpacity="0.88" />
        <rect x="20.8" y="15.4" width="2.1" height="9.2" rx="1.05" fill={`url(#${accentId})`} />
        <rect x="24.0" y="17.8" width="2.1" height="4.4" rx="1.05" fill={`url(#${accentId})`} fillOpacity="0.72" />
      </g>
    </svg>
  );
}
