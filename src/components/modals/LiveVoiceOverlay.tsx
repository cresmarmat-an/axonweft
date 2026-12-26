import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Mic, MicOff, Volume2, X } from 'lucide-react';
import { BrowserMicRecorder, transcribeFloat32WithWhisper } from '../../lib/voiceRecorder';
import { useWorkspaceStore } from '../../store/workspaceStore';

type VoicePhase = 'listening' | 'hearing' | 'thinking' | 'speaking' | 'paused';

export function LiveVoiceOverlay() {
  const open = useWorkspaceStore((s) => s.liveVoiceOpen);
  const setOpen = useWorkspaceStore((s) => s.setLiveVoiceOpen);
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const sendChat = useWorkspaceStore((s) => s.sendChat);
  const createGeneralProject = useWorkspaceStore((s) => s.createGeneralProject);
  const openGeneralProject = useWorkspaceStore((s) => s.openGeneralProject);

  const [phase, setPhase] = useState<VoicePhase>('listening');
  const [level, setLevel] = useState(0);
  const [lastHeard, setLastHeard] = useState('');
  const [lastReply, setLastReply] = useState('');
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<BrowserMicRecorder | null>(null);
  const activeRef = useRef(false);
  const heardSpeechRef = useRef(false);
  const lastLoudAtRef = useRef(0);
  const busyRef = useRef(false);

  const stopAll = () => {
    activeRef.current = false;
    try {
      recorderRef.current?.stop();
    } catch {
      /* ignore */
    }
    recorderRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  };

  const speakShort = (text: string): Promise<void> => {
    return new Promise((resolve) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        resolve();
        return;
      }
      window.speechSynthesis.cancel();
      const plain = text
        .replace(/```[\s\S]*?```/g, ' Code updated. ')
        .replace(/[#*_`>[\]()]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 360);
      if (!plain) {
        resolve();
        return;
      }
      const u = new SpeechSynthesisUtterance(plain);
      u.rate = 1.05;
      u.onend = () => resolve();
      u.onerror = () => resolve();
      window.speechSynthesis.speak(u);
    });
  };

  const startListeningCycle = async () => {
    if (!activeRef.current || busyRef.current) return;
    setError(null);
    setPhase('listening');
    heardSpeechRef.current = false;
    lastLoudAtRef.current = Date.now();

    const rec = new BrowserMicRecorder();
    recorderRef.current = rec;
    try {
      await rec.start((lvl: number) => {
        setLevel(lvl);
        if (lvl >= 14) {
          if (!heardSpeechRef.current) {
            heardSpeechRef.current = true;
            setPhase('hearing');
          }
          lastLoudAtRef.current = Date.now();
        }
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Microphone access blocked.');
      setPhase('paused');
    }
  };

  const finishUtterance = async () => {
    if (busyRef.current || !recorderRef.current) return;
    busyRef.current = true;
    setPhase('thinking');
    setLevel(0);

    try {
      const pcm = await recorderRef.current.stop();
      recorderRef.current = null;
      if (!pcm || pcm.length < 1600) {
        busyRef.current = false;
        if (activeRef.current) void startListeningCycle();
        return;
      }

      const modelId = globalConfig?.voice?.whisperModel || 'Xenova/whisper-tiny.en';
      const transcript = (await transcribeFloat32WithWhisper(pcm, undefined, modelId)).trim();
      if (!transcript) {
        busyRef.current = false;
        if (activeRef.current) void startListeningCycle();
        return;
      }

      setLastHeard(transcript);
      if (!useWorkspaceStore.getState().rootPath) {
        const proj = await createGeneralProject('Voice Chat', 'Hands-free voice notes', '');
        if (proj) await openGeneralProject(proj);
      }

      await sendChat(transcript);
      const latestMsgs = useWorkspaceStore.getState().chat;
      const reply = [...latestMsgs].reverse().find((m) => m.role === 'assistant')?.text ?? '';
      if (reply && activeRef.current) {
        setLastReply(reply.slice(0, 260));
        setPhase('speaking');
        await speakShort(reply);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      busyRef.current = false;
      if (activeRef.current) {
        void startListeningCycle();
      }
    }
  };

  useEffect(() => {
    if (!open) {
      stopAll();
      return;
    }
    activeRef.current = true;
    void startListeningCycle();

    const vadTimer = window.setInterval(() => {
      if (!activeRef.current || busyRef.current) return;
      if (heardSpeechRef.current && Date.now() - lastLoudAtRef.current > 1350) {
        void finishUtterance();
      }
    }, 220);

    return () => {
      window.clearInterval(vadTimer);
      stopAll();
    };
  }, [open, rootPath]);

  if (!open) return null;

  const orbScale = 1 + Math.min(0.45, (level / 100) * 0.45);
  const phaseLabel =
    phase === 'listening'
      ? 'Listening... just speak'
      : phase === 'hearing'
        ? 'Hearing you...'
        : phase === 'thinking'
          ? 'Thinking...'
          : phase === 'speaking'
            ? 'Speaking (tap orb to interrupt)'
            : 'Paused';

  return createPortal(
    <div className="fixed inset-0 z-[115] bg-[var(--backdrop)] backdrop-blur-md flex items-center justify-center p-6">
      <div className="w-full max-w-[420px] rounded-3xl glass-modal p-6 flex flex-col items-center gap-5 text-center">
        <div className="w-full flex items-center justify-between">
          <span className="text-xs font-medium text-[var(--foreground)]">Live Voice</span>
          <button
            type="button"
            onClick={() => {
              stopAll();
              setOpen(false);
            }}
            className="h-7 w-7 rounded-full glass-pill flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            <X size={13} />
          </button>
        </div>

        {/* Reactive Liquid Glass Orb */}
        <button
          type="button"
          onClick={() => {
            if (phase === 'speaking') {
              if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                window.speechSynthesis.cancel();
              }
              void startListeningCycle();
            } else if (phase === 'hearing') {
              void finishUtterance();
            } else if (phase === 'paused') {
              activeRef.current = true;
              void startListeningCycle();
            } else {
              stopAll();
              setPhase('paused');
            }
          }}
          className="relative w-32 h-32 rounded-full flex items-center justify-center focus:outline-none my-2"
        >
          <span
            style={{ transform: `scale(${orbScale})` }}
            className="absolute inset-0 rounded-full bg-accent/25 blur-xl transition-transform duration-100 pointer-events-none"
          />
          <span
            style={{ transform: `scale(${1 + (orbScale - 1) * 0.5})` }}
            className="relative w-24 h-24 rounded-full glass-gem flex items-center justify-center transition-transform duration-100"
          >
            {phase === 'speaking' ? (
              <Volume2 size={30} />
            ) : phase === 'paused' ? (
              <MicOff size={28} />
            ) : (
              <Mic size={30} />
            )}
          </span>
        </button>

        <div className="space-y-1">
          <div className="text-sm font-semibold text-[var(--foreground)]">{phaseLabel}</div>
          {error && <div className="text-xs text-[var(--error)]">{error}</div>}
          {lastHeard && (
            <div className="text-xs text-[var(--muted-foreground)] italic line-clamp-2">
              &ldquo;{lastHeard}&rdquo;
            </div>
          )}
          {lastReply && (
            <div className="text-xs text-foreground/85 line-clamp-3 pt-1">{lastReply}</div>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            stopAll();
            setOpen(false);
          }}
          className="h-9 px-5 rounded-xl glass-pill text-xs text-[var(--foreground)]"
        >
          End Voice
        </button>
      </div>
    </div>,
    document.body
  );
}
