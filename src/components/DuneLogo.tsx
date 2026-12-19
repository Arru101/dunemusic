import { useId } from 'react';

interface DuneLogoProps {
  size?: number;
  className?: string;
  isPlaying?: boolean;
}

/**
 * Obsidian-Bronze & Molten Champagne animated "D" monogram:
 * - Sculpted velvet-espresso squircle with warm copper ambient core
 * - Hairline metallic rim + rotating orbital acoustic arc with glowing spark
 * - Architectural champagne-gold "D" crest + 3 living harmonic soundbars
 * - Subtle periodic satin sheen sweep (pauses cleanly in eco / reduced-motion)
 */
export function DuneLogo({ size = 36, className, isPlaying = false }: DuneLogoProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `duneBg_${uid}`;
  const coreId = `duneCore_${uid}`;
  const rimId = `duneRim_${uid}`;
  const goldId = `duneGold_${uid}`;
  const barId = `duneBar_${uid}`;
  const sheenId = `duneSheen_${uid}`;
  const clipId = `duneClip_${uid}`;
  const glowId = `duneGlow_${uid}`;

  const cls = [
    'dune-logo-svg',
    isPlaying ? 'is-playing' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 44 44"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cls}
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <rect x="2" y="2" width="40" height="40" rx="12.5" />
        </clipPath>

        {/* Velvet Obsidian-Espresso Base */}
        <linearGradient id={bgId} x1="4" y1="2" x2="40" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2B1F18" />
          <stop offset="52%" stopColor="#1B130F" />
          <stop offset="100%" stopColor="#0E0907" />
        </linearGradient>

        {/* Molten Amber-Copper Inner Core Aura */}
        <radialGradient
          id={coreId}
          cx="0"
          cy="0"
          r="1"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(22 26) rotate(-90) scale(23 26)"
        >
          <stop offset="0%" stopColor="#E6964B" stopOpacity="0.46" />
          <stop offset="48%" stopColor="#B85C24" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#0E0907" stopOpacity="0" />
        </radialGradient>

        {/* Metallic Hairline Border Gradient */}
        <linearGradient id={rimId} x1="3" y1="2" x2="41" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FBE6C9" stopOpacity="0.58" />
          <stop offset="35%" stopColor="#D89151" stopOpacity="0.32" />
          <stop offset="72%" stopColor="#6E3B1E" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#F2C894" stopOpacity="0.42" />
        </linearGradient>

        {/* Sculpted Champagne-Gold Monogram */}
        <linearGradient id={goldId} x1="12" y1="10" x2="34" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFDF9" />
          <stop offset="36%" stopColor="#F7DFB9" />
          <stop offset="74%" stopColor="#E29E5B" />
          <stop offset="100%" stopColor="#B96528" />
        </linearGradient>

        {/* Luminous Ivory-Gold Equalizer Bars */}
        <linearGradient id={barId} x1="22" y1="15" x2="22" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFBF2" />
          <stop offset="60%" stopColor="#F6D19E" />
          <stop offset="100%" stopColor="#D88342" />
        </linearGradient>

        {/* Periodic Glass Shimmer Sweep */}
        <linearGradient id={sheenId} x1="0" y1="0" x2="18" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
          <stop offset="48%" stopColor="#FFF4E0" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>

        <filter id={glowId} x="8" y="8" width="28" height="28" filterUnits="userSpaceOnUse">
          <feDropShadow dx="0" dy="1.2" stdDeviation="1.35" floodColor="#E58B3C" floodOpacity="0.34" />
        </filter>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        {/* Base squircle */}
        <rect x="2" y="2" width="40" height="40" rx="12.5" fill={`url(#${bgId})`} />

        {/* Breathing warm copper core */}
        <rect className="dune-logo-core" x="2" y="2" width="40" height="40" rx="12.5" fill={`url(#${coreId})`} />

        {/* Subtle minimalist desert dune horizon curve at bottom */}
        <path
          d="M2 31.5C11.5 27.5 18.5 34.5 28 31.2C33.5 29.2 38.2 30.2 42 32.8V42H2V31.5Z"
          fill="rgba(229, 154, 84, 0.08)"
        />
        <path
          d="M2 34.5C12.5 31 21 37.2 31 34C36 32.2 39.5 33.2 42 35V42H2V34.5Z"
          fill="rgba(244, 196, 134, 0.05)"
        />

        {/* Delicate static inner acoustic track */}
        <circle cx="22" cy="22" r="16.1" stroke="rgba(247, 219, 178, 0.09)" strokeWidth="0.7" />

        {/* Rotating orbital arc + glowing spark */}
        <g className="dune-logo-orbit">
          <circle
            cx="22"
            cy="22"
            r="16.1"
            stroke={`url(#${rimId})`}
            strokeWidth="0.95"
            strokeLinecap="round"
            strokeDasharray="18 32 6 46"
            opacity="0.72"
          />
          <circle cx="22" cy="5.9" r="1.25" fill="#FFF4DE" />
        </g>

        {/* Sculpted minimal "D" monogram + living harmonic bars */}
        <g filter={`url(#${glowId})`}>
          {/* Architectural vertical stem */}
          <rect x="13" y="11.8" width="3.1" height="20.4" rx="1.55" fill={`url(#${goldId})`} />

          {/* Sweeping chamfered D-arc */}
          <path
            d="M15.8 13.3H21.7C27.6 13.3 31.4 16.9 31.4 22C31.4 27.1 27.6 30.7 21.7 30.7H15.8"
            stroke={`url(#${goldId})`}
            strokeWidth="2.95"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* 3 harmonic equalizer bars */}
          <rect
            className="dune-logo-bar dune-logo-bar-1"
            x="19.1"
            y="18.2"
            width="2.15"
            height="7.6"
            rx="1.075"
            fill={`url(#${barId})`}
          />
          <rect
            className="dune-logo-bar dune-logo-bar-2"
            x="22.45"
            y="15.8"
            width="2.15"
            height="12.4"
            rx="1.075"
            fill={`url(#${barId})`}
          />
          <rect
            className="dune-logo-bar dune-logo-bar-3"
            x="25.8"
            y="18.9"
            width="2.15"
            height="6.2"
            rx="1.075"
            fill={`url(#${barId})`}
          />
        </g>

        {/* Periodic diagonal satin sheen sweep */}
        <rect
          className="dune-logo-sheen"
          x="-18"
          y="-10"
          width="16"
          height="64"
          fill={`url(#${sheenId})`}
        />
      </g>

      {/* Crisp metallic outer hairline rim */}
      <rect
        x="2.5"
        y="2.5"
        width="39"
        height="39"
        rx="12"
        stroke={`url(#${rimId})`}
        strokeWidth="1"
      />
    </svg>
  );
}
