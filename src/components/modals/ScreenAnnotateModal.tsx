import { useEffect, useRef, useState } from 'react';
import { Camera, Check, Eraser, Loader2, PenTool, Square, Undo2, X } from 'lucide-react';
import { formatIpcError, tauriApi } from '../../lib/tauriApi';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { ChatAttachment } from '../../types/domain';

interface Stroke {
  kind: 'pen' | 'rect';
  color: string;
  points: { x: number; y: number }[];
}

export function ScreenAnnotateModal({
  open,
  onClose,
  initialBase64,
}: {
  open: boolean;
  onClose: () => void;
  initialBase64?: string | null;
}) {
  const addInlineAttachment = useWorkspaceStore((s) => s.addInlineAttachment);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [imgBase64, setImgBase64] = useState<string | null>(initialBase64 ?? null);
  const [capturing, setCapturing] = useState(false);
  const [tool, setTool] = useState<'pen' | 'rect'>('pen');
  const [color, setColor] = useState('#ef4444');
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const drawingRef = useRef(false);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (initialBase64) setImgBase64(initialBase64);
  }, [initialBase64]);

  const redraw = (currentStrokes: Stroke[], liveStroke?: Stroke | null) => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const all = liveStroke ? [...currentStrokes, liveStroke] : currentStrokes;
    for (const s of all) {
      if (s.points.length < 2) continue;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 3.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (s.kind === 'rect') {
        const first = s.points[0];
        const last = s.points[s.points.length - 1];
        ctx.strokeRect(first.x, first.y, last.x - first.x, last.y - first.y);
      } else {
        ctx.beginPath();
        ctx.moveTo(s.points[0].x, s.points[0].y);
        for (let i = 1; i < s.points.length; i++) {
          ctx.lineTo(s.points[i].x, s.points[i].y);
        }
        ctx.stroke();
      }
    }
  };

  useEffect(() => {
    if (!open || !imgBase64) return;
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      const canvas = canvasRef.current;
      if (canvas) {
        const scale = Math.min(1, 1280 / Math.max(1, img.width));
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        redraw(strokes);
      }
    };
    img.src = `data:image/png;base64,${imgBase64}`;
  }, [open, imgBase64]);

  useEffect(() => {
    redraw(strokes);
  }, [strokes]);

  if (!open) return null;

  const captureScreen = async () => {
    setCapturing(true);
    try {
      const w = Math.min(1920, window.screen.width || 1440);
      const h = Math.min(1080, window.screen.height || 900);
      const b64 = await tauriApi.captureScreenRegion(0, 0, w, h);
      setStrokes([]);
      setImgBase64(b64);
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    } finally {
      setCapturing(false);
    }
  };

  const toCanvasCoords = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((ev.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((ev.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
  };

  const handleAttach = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/png');
    const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    const att: ChatAttachment = {
      id: `snip-${Date.now().toString(36)}`,
      name: `annotated-screen-${Date.now().toString(36).slice(-4)}.png`,
      path: 'screen-capture.png',
      mimeType: 'image/png',
      isImage: true,
      byteSize: Math.round((b64.length * 3) / 4),
      base64Data: b64,
    };
    addInlineAttachment(att);
    showToast('Attached annotated screenshot to Chat', 'success');
    onClose();
  };

  return (
    <div
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-[10px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-4xl max-h-[88vh] rounded-2xl glass-modal flex flex-col overflow-hidden">
        <div className="h-12 px-4 bg-white/[0.02] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--foreground)]">
            <Camera size={14} className="text-[var(--accent)]" />
            <span>Screen Capture &amp; Annotate</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void captureScreen()}
              disabled={capturing}
              className="h-7 px-2.5 rounded-lg glass-pill text-xs text-[var(--foreground)] flex items-center gap-1"
            >
              {capturing ? <Loader2 size={12} className="animate-spin" /> : <Camera size={12} />}
              <span>{imgBase64 ? 'Recapture' : 'Capture Screen'}</span>
            </button>
            <button
              type="button"
              onClick={() => setTool('pen')}
              className={`h-7 px-2 rounded-lg text-xs flex items-center gap-1 ${
                tool === 'pen' ? 'glass-gem' : 'glass-pill text-[var(--muted-foreground)]'
              }`}
            >
              <PenTool size={11} /> Pen
            </button>
            <button
              type="button"
              onClick={() => setTool('rect')}
              className={`h-7 px-2 rounded-lg text-xs flex items-center gap-1 ${
                tool === 'rect' ? 'glass-gem' : 'glass-pill text-[var(--muted-foreground)]'
              }`}
            >
              <Square size={11} /> Box
            </button>
            {['#ef4444', '#f59e0b', '#38bdf8', '#22c55e'].map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                style={{ backgroundColor: c }}
                className={`w-5 h-5 rounded-full transition-transform ${
                  color === c ? 'scale-110 ring-2 ring-white/80' : 'opacity-70'
                }`}
              />
            ))}
            <button
              type="button"
              title="Undo stroke"
              disabled={strokes.length === 0}
              onClick={() => setStrokes((prev) => prev.slice(0, -1))}
              className="h-7 w-7 rounded-lg glass-pill flex items-center justify-center text-[var(--muted-foreground)] disabled:opacity-35"
            >
              <Undo2 size={12} />
            </button>
            <button
              type="button"
              title="Clear drawings"
              disabled={strokes.length === 0}
              onClick={() => setStrokes([])}
              className="h-7 w-7 rounded-lg glass-pill flex items-center justify-center text-[var(--muted-foreground)] disabled:opacity-35"
            >
              <Eraser size={12} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-7 w-7 rounded-lg glass-pill flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-auto p-4 flex items-center justify-center bg-black/25">
          {imgBase64 ? (
            <canvas
              ref={canvasRef}
              onMouseDown={(ev) => {
                drawingRef.current = true;
                const pt = toCanvasCoords(ev);
                activeStrokeRef.current = { kind: tool, color, points: [pt, pt] };
              }}
              onMouseMove={(ev) => {
                if (!drawingRef.current || !activeStrokeRef.current) return;
                const pt = toCanvasCoords(ev);
                activeStrokeRef.current.points.push(pt);
                redraw(strokes, activeStrokeRef.current);
              }}
              onMouseUp={() => {
                if (!drawingRef.current || !activeStrokeRef.current) return;
                drawingRef.current = false;
                const finished = activeStrokeRef.current;
                activeStrokeRef.current = null;
                setStrokes((prev) => [...prev, finished]);
              }}
              className="max-w-full max-h-[65vh] rounded-xl cursor-crosshair shadow-[0_10px_28px_rgba(0,0,0,0.6)]"
            />
          ) : (
            <div className="text-center space-y-3 py-10">
              <div className="text-xs text-[var(--muted-foreground)]">
                Capture your desktop or browser window, circle any UI bug, and attach it straight to AI Chat.
              </div>
              <button
                type="button"
                disabled={capturing}
                onClick={() => void captureScreen()}
                className="h-8 px-4 rounded-xl glass-gem text-xs font-medium inline-flex items-center gap-1.5"
              >
                {capturing ? <Loader2 size={13} className="animate-spin" /> : <Camera size={13} />}
                <span>Capture Now</span>
              </button>
            </div>
          )}
        </div>

        <div className="px-4 py-3 bg-white/[0.02] flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3.5 rounded-xl glass-pill text-xs text-[var(--foreground)]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!imgBase64}
            onClick={handleAttach}
            className="h-8 px-4 rounded-xl glass-gem text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
          >
            <Check size={13} />
            <span>Attach to Chat</span>
          </button>
        </div>
      </div>
    </div>
  );
}
