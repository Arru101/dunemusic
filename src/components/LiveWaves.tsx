import { useEffect, useRef } from 'react';

interface LiveWavesProps {
  isPlaying: boolean;
  analyser?: AnalyserNode | null;
  bars?: number;
  height?: number;
  barWidth?: number;
  gap?: number;
  variant?: 'inline' | 'spectrum';
}

export function LiveWaves({
  isPlaying,
  analyser = null,
  bars = 5,
  height = 18,
  barWidth = 3,
  gap = 2.5,
  variant = 'inline',
}: LiveWavesProps) {
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const data = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
    let phase = 0;

    const renderFrame = () => {
      phase += 0.11;

      if (analyser && data && isPlaying) {
        analyser.getByteFrequencyData(data);
      }

      let hasSignal = false;
      if (data) {
        for (let i = 0; i < Math.min(data.length, 24); i++) {
          if (data[i] > 2) {
            hasSignal = true;
            break;
          }
        }
      }

      for (let i = 0; i < bars; i++) {
        const el = barRefs.current[i];
        if (!el) continue;

        let level = 0.18;
        if (isPlaying) {
          if (prefersReduced) {
            level = 0.45 + ((i % 3) * 0.16);
          } else if (hasSignal && data) {
            // Perceptual band mapping: log-spaced bins span bass→treble instead
            // of clustering every bar inside the first few bass bins.
            const norm = bars <= 1 ? 0 : i / (bars - 1);
            const binIndex = Math.min(
              data.length - 1,
              Math.floor(Math.pow(norm, 1.55) * Math.min(data.length, 96) * 0.92)
            );
            const raw = data[binIndex] / 255;
            const organic = 0.14 * Math.sin(phase * 1.4 + i * 0.65);
            level = Math.min(1, Math.max(0.16, raw * 0.92 + Math.abs(organic)));
          } else {
            // Smooth multi-harmonic live wave motion
            const centerBias =
              variant === 'spectrum'
                ? 1 - Math.abs(i - (bars - 1) / 2) / (bars * 0.65)
                : 0.85;
            const wave =
              0.5 +
              0.32 * Math.sin(phase * 1.35 + i * 0.72) +
              0.18 * Math.cos(phase * 2.1 - i * 0.48);
            level = Math.min(1, Math.max(0.18, wave * Math.max(0.45, centerBias)));
          }
        }

        el.style.transform = `scaleY(${level.toFixed(3)})`;
      }

      if (isPlaying && !prefersReduced) {
        rafRef.current = window.requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();
    return () => {
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying, analyser, bars, variant]);

  return (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-flex',
        alignItems: variant === 'spectrum' ? 'center' : 'flex-end',
        justifyContent: 'center',
        gap,
        height,
      }}
    >
      {Array.from({ length: bars }).map((_, idx) => (
        <span
          key={idx}
          ref={(node) => {
            barRefs.current[idx] = node;
          }}
          style={{
            width: barWidth,
            height: '100%',
            borderRadius: 999,
            background:
              variant === 'spectrum'
                ? 'linear-gradient(180deg, var(--accent-warm), var(--accent-primary))'
                : 'currentColor',
            transformOrigin: variant === 'spectrum' ? 'center' : 'bottom',
            transform: 'scaleY(0.2)',
            transition: isPlaying ? 'transform 65ms linear' : 'transform 220ms var(--ease-dune)',
            willChange: 'transform',
          }}
        />
      ))}
    </span>
  );
}
