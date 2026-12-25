import axonIconUrl from '../../assets/axonweft-icon.png';

/*
    Official Axonweft brand emblem and typographic mark derived directly from
    the bundled woven sapphire-and-cyan neural ribbon icon.
*/
export function AxonweftLogoMark({
  size = 32,
  glow = false,
  className = '',
}: {
  size?: number;
  glow?: boolean;
  className?: string;
}) {
  return (
    <span
      style={{ width: size, height: size }}
      className={`relative inline-flex items-center justify-center shrink-0 select-none ${className}`}
    >
      {glow && (
        <span
          aria-hidden="true"
          style={{
            background:
              'radial-gradient(circle, rgba(46, 196, 246, 0.32) 0%, rgba(46, 107, 240, 0.14) 48%, transparent 72%)',
          }}
          className="absolute -inset-2.5 rounded-full blur-md pointer-events-none"
        />
      )}
      <img
        src={axonIconUrl}
        alt="Axonweft"
        width={size}
        height={size}
        draggable={false}
        className="relative w-full h-full object-contain drop-shadow-[0_2px_10px_rgba(46,196,246,0.28)]"
      />
    </span>
  );
}

export function AxonweftStudioGlyph({ size = 20 }: { size?: number }) {
  return <AxonweftLogoMark size={size} />;
}

export function AxonweftBlockWordmark({
  className = '',
}: {
  cell?: number;
  gap?: number;
  className?: string;
}) {
  return (
    <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <AxonweftLogoMark size={30} glow />
      <span className="text-lg font-semibold tracking-[-0.03em] text-[var(--foreground)]">
        Axon<span className="text-[var(--accent)]">weft</span>
      </span>
    </div>
  );
}
