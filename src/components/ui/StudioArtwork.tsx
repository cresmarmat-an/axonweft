/*
    Original monochrome block-matrix vector artwork for Axonweft.
    Uses a clean 5-row geometric pixel font so empty states and the start
    screen carry crisp architectural character without raster assets.
*/
const LETTER_PATTERNS: Record<string, string[]> = {
  A: ['0110', '1001', '1111', '1001', '1001'],
  X: ['1001', '1001', '0110', '1001', '1001'],
  O: ['0110', '1001', '1001', '1001', '0110'],
  N: ['1001', '1101', '1011', '1001', '1001'],
  W: ['10001', '10001', '10101', '11011', '10001'],
  E: ['1111', '1000', '1110', '1000', '1111'],
  F: ['1111', '1000', '1110', '1000', '1000'],
  T: ['11111', '00100', '00100', '00100', '00100'],
};

export function AxonweftBlockWordmark({
  cell = 6,
  gap = 1,
  className = '',
}: {
  cell?: number;
  gap?: number;
  className?: string;
}) {
  const letters = 'AXONWEFT'.split('');
  const step = cell + gap;
  const letterGap = cell * 1.45;
  const rects: { x: number; y: number; tone: 'solid' | 'muted' }[] = [];

  let cursorX = 0;
  letters.forEach((ch, letterIdx) => {
    const rows = LETTER_PATTERNS[ch] ?? [];
    const cols = rows[0]?.length ?? 4;
    const tone: 'solid' | 'muted' = letterIdx < 4 ? 'solid' : 'muted';
    rows.forEach((row, rIdx) => {
      for (let cIdx = 0; cIdx < row.length; cIdx += 1) {
        if (row[cIdx] === '1') {
          rects.push({
            x: cursorX + cIdx * step,
            y: rIdx * step,
            tone,
          });
        }
      }
    });
    cursorX += cols * step + letterGap;
  });

  const width = Math.max(10, cursorX - letterGap);
  const height = 5 * step - gap;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Axonweft"
      className={className}
    >
      {rects.map((r, i) => (
        <rect
          key={i}
          x={r.x}
          y={r.y}
          width={cell}
          height={cell}
          rx={1}
          fill={r.tone === 'solid' ? 'currentColor' : 'var(--muted-foreground)'}
          opacity={r.tone === 'solid' ? 0.94 : 0.72}
        />
      ))}
    </svg>
  );
}

export function AxonweftStudioGlyph({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="2" y="2" width="20" height="20" rx="5" stroke="currentColor" strokeWidth="1.5" opacity="0.28" />
      <rect x="6" y="6" width="5" height="5" rx="1" fill="currentColor" opacity="0.92" />
      <rect x="13" y="6" width="5" height="5" rx="1" fill="currentColor" opacity="0.45" />
      <rect x="6" y="13" width="5" height="5" rx="1" fill="currentColor" opacity="0.45" />
      <rect x="13" y="13" width="5" height="5" rx="1" fill="currentColor" opacity="0.92" />
    </svg>
  );
}
