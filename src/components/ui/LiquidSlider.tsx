import { useState } from 'react';

interface LiquidSliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  ariaLabel?: string;
  onChange: (value: number) => void;
  className?: string;
}

/*
    Sculpted Glass-Neumorphic slider with a recessed groove track, a center-locked
    luminous fill bar, and an unclipped frosted crystal handle (zero track seam
    cutting through the thumb at any position or zoom level).
*/
export function LiquidSlider({
  value,
  min,
  max,
  step = 1,
  ariaLabel,
  onChange,
  className = '',
}: LiquidSliderProps) {
  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [focused, setFocused] = useState(false);

  const span = max - min;
  const ratio = span > 0 ? Math.max(0, Math.min(1, (value - min) / span)) : 0;
  const centerPos = `calc(14px + (100% - 28px) * ${ratio})`;

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`relative h-7 flex items-center select-none overflow-visible ${className}`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none relative w-full h-[8px] rounded-full glass-well overflow-hidden"
      >
        <div
          style={{ width: centerPos }}
          className="absolute inset-y-[1px] left-[1px] rounded-full glass-slider-fill"
        />
      </div>

      <span
        aria-hidden="true"
        style={{
          left: centerPos,
          transform: `translate(-50%, -50%) scale(${dragging ? 1.1 : hovered ? 1.05 : 1})`,
        }}
        className={`pointer-events-none absolute top-1/2 w-[28px] h-[18px] rounded-full glass-slider-knob transition-transform duration-150 ${
          focused ? 'shadow-[0_0_10px_-2px_var(--accent)]' : ''
        }`}
      />

      <input
        type="range"
        aria-label={ariaLabel}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(ev) => onChange(Number(ev.target.value))}
        onPointerDown={() => setDragging(true)}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
        onBlur={() => {
          setDragging(false);
          setFocused(false);
        }}
        onFocus={() => setFocused(true)}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 m-0"
      />
    </div>
  );
}
