import { memo, useCallback, useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface GenreSliderProps {
  categories: string[];
  selected: string;
  onSelect: (category: string) => void;
}

export const GenreSlider = memo(function GenreSlider({ categories, selected, onSelect }: GenreSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const pillRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const dragState = useRef<{ active: boolean; startX: number; scrollLeft: number; moved: boolean }>({
    active: false,
    startX: 0,
    scrollLeft: 0,
    moved: false,
  });

  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const updateEdgeState = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateEdgeState();
    const el = trackRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateEdgeState);
    ro.observe(el);
    return () => ro.disconnect();
  }, [categories, updateEdgeState]);

  useEffect(() => {
    const btn = pillRefs.current[selected];
    if (btn) {
      btn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [selected]);

  const slideBy = (direction: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    const distance = Math.max(180, Math.round(el.clientWidth * 0.52));
    el.scrollBy({ left: direction * distance, behavior: 'smooth' });
  };

  const handleWheel = (e: WheelEvent<HTMLDivElement>) => {
    const el = trackRef.current;
    if (!el || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    if (el.scrollWidth <= el.clientWidth) return;
    el.scrollLeft += e.deltaY;
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const el = trackRef.current;
    if (!el) return;
    dragState.current = {
      active: true,
      startX: e.clientX,
      scrollLeft: el.scrollLeft,
      moved: false,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const el = trackRef.current;
    if (!el || !dragState.current.active) return;
    const delta = e.clientX - dragState.current.startX;
    if (Math.abs(delta) > 6 && !dragState.current.moved) {
      dragState.current.moved = true;
      setIsDragging(true);
    }
    if (dragState.current.moved) {
      el.scrollLeft = dragState.current.scrollLeft - delta;
    }
  };

  const handlePointerUp = () => {
    dragState.current.active = false;
    setIsDragging(false);
  };

  const maskClass =
    canScrollLeft && canScrollRight
      ? 'is-masked-both'
      : canScrollLeft
        ? 'is-masked-left'
        : canScrollRight
          ? 'is-masked-right'
          : '';

  return (
    <div className="genre-slider-shell" role="region" aria-label="Music categories">
      {canScrollLeft && (
        <button
          type="button"
          className="genre-slider-arrow is-left hide-on-mobile"
          onClick={() => slideBy(-1)}
          aria-label="Slide categories left"
        >
          <ChevronLeft size={15} />
        </button>
      )}

      <div
        ref={trackRef}
        className={`genre-slider-track ${maskClass}${isDragging ? ' is-dragging' : ''}`}
        onScroll={updateEdgeState}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerUp}
      >
        {categories.map((cat) => {
          const active = selected === cat;
          return (
            <button
              key={cat}
              ref={(node) => {
                pillRefs.current[cat] = node;
              }}
              type="button"
              aria-pressed={active}
              className={`genre-pill ${active ? 'active' : ''}`}
              onClick={() => {
                if (dragState.current.moved) {
                  dragState.current.moved = false;
                  return;
                }
                onSelect(cat);
              }}
            >
              {cat}
            </button>
          );
        })}
      </div>

      {canScrollRight && (
        <button
          type="button"
          className="genre-slider-arrow is-right hide-on-mobile"
          onClick={() => slideBy(1)}
          aria-label="Slide categories right"
        >
          <ChevronRight size={15} />
        </button>
      )}
    </div>
  );
});
