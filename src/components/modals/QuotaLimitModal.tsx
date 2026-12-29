import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, FileCode2, Pause, X } from 'lucide-react';
import { getConnectedProviders } from '../../lib/providers';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { ProviderIcon } from '../ui/ProviderIcon';

export function QuotaLimitModal() {
  const prompt = useWorkspaceStore((s) => s.quotaLimitPrompt);
  const providers = useWorkspaceStore((s) => s.providers);
  const resolveQuotaLimitPrompt = useWorkspaceStore((s) => s.resolveQuotaLimitPrompt);
  const openSettings = useWorkspaceStore((s) => s.openSettings);

  const connected = useMemo(() => getConnectedProviders(providers), [providers]);

  const modelChoices = useMemo(() => {
    const out: { key: string; providerId: string; providerName: string; model: string }[] = [];
    for (const p of connected) {
      for (const m of p.models) {
        out.push({
          key: `${p.id}::${m}`,
          providerId: p.id,
          providerName: p.shortName,
          model: m,
        });
      }
    }
    return out;
  }, [connected]);

  const [selectedKey, setSelectedKey] = useState('');
  const [applyToRest, setApplyToRest] = useState(true);
  const [steeringNote, setSteeringNote] = useState('');

  useEffect(() => {
    if (!prompt) return;
    useWorkspaceStore.getState().pushOverlayBlock();
    const alternate = modelChoices.find(
      (c) => !(c.providerId === prompt.provider && c.model === prompt.model)
    );
    setSelectedKey(alternate?.key ?? modelChoices[0]?.key ?? '');
    setApplyToRest(prompt.source === 'canvas');
    setSteeringNote('');
    return () => {
      useWorkspaceStore.getState().popOverlayBlock();
    };
  }, [prompt, modelChoices]);

  if (!prompt) return null;

  const chosen = modelChoices.find((c) => c.key === selectedKey) ?? null;

  const handlePause = () => {
    void resolveQuotaLimitPrompt({
      requestId: prompt.requestId,
      action: 'pause',
      provider: null,
      model: null,
      applyToRestOfRun: false,
      steeringNote: null,
    });
  };

  const handleContinue = () => {
    if (!chosen) return;
    void resolveQuotaLimitPrompt({
      requestId: prompt.requestId,
      action: 'continue',
      provider: chosen.providerId,
      model: chosen.model,
      applyToRestOfRun: applyToRest,
      steeringNote: steeringNote.trim() || null,
    });
  };

  const sourceLabel =
    prompt.source === 'canvas'
      ? `Canvas Stage${prompt.nodeTitle ? `: ${prompt.nodeTitle}` : ''}`
      : prompt.source === 'team'
        ? `Team Agent${prompt.agentName ? `: ${prompt.agentName}` : ''}`
        : `Chat${prompt.agentName ? ` (${prompt.agentName})` : ''}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Usage Limit Reached"
      className="fixed inset-0 z-[75] bg-[var(--backdrop)] backdrop-blur-md flex items-center justify-center p-4 animate-backdrop-in"
    >
      <div className="w-full max-w-[540px] rounded-[var(--radius-lg)] glass-modal overflow-hidden animate-modal-in">
        <div className="px-5 py-4 bg-white/[0.025] shadow-[0_6px_18px_-8px_rgba(0,2,12,0.55)] flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="h-9 w-9 rounded-[var(--radius-sm)] bg-warning/15 text-[var(--warning)] flex items-center justify-center shrink-0 mt-0.5">
              <AlertTriangle size={17} strokeWidth={1.85} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[var(--foreground)]">
                Usage Limit Reached
              </h2>
              <p className="text-xs text-[var(--muted-foreground)] mt-0.5 truncate">
                {sourceLabel} paused with progress preserved. Pick another model to continue.
              </p>
            </div>
          </div>
          <button
            type="button"
            title="Pause & Save Progress"
            onClick={handlePause}
            className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] shrink-0"
          >
            <X size={14} />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div className="rounded-[var(--radius-md)] glass-well p-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 font-medium text-[var(--foreground)]">
                <ProviderIcon providerId={prompt.provider} size={14} />
                <span className="font-mono">
                  {prompt.provider} / {prompt.model || 'default'}
                </span>
              </span>
              {prompt.resetsAt && (
                <span className="font-mono text-[10.5px] text-[var(--warning)]">
                  Resets {prompt.resetsAt}
                </span>
              )}
            </div>
            <div className="text-[11px] text-[var(--muted-foreground)] leading-relaxed">
              {prompt.detail}
            </div>
          </div>

          {prompt.touchedFiles.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-[var(--muted-foreground)]">
                Files already modified ({prompt.touchedFiles.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {prompt.touchedFiles.slice(0, 8).map((file) => (
                  <span
                    key={file}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-xs)] glass-well font-mono text-[10.5px] text-[var(--foreground)]"
                  >
                    <FileCode2 size={10} className="text-[var(--accent)]" />
                    <span>{file}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-[var(--foreground)]">
                Continue with Model
              </label>
              <button
                type="button"
                onClick={() => openSettings('providers')}
                className="text-[11px] text-[var(--accent)] hover:underline"
              >
                Add Provider
              </button>
            </div>
            {modelChoices.length === 0 ? (
              <div className="rounded-[var(--radius-sm)] glass-well px-3 py-2.5 text-[11px] text-[var(--muted-foreground)]">
                No alternate AI provider is connected. Open Settings to connect another CLI, API key, or local model.
              </div>
            ) : (
              <div className="max-h-[168px] overflow-y-auto hairline-scroll space-y-1 pr-0.5">
                {modelChoices.map((choice) => {
                  const isSame =
                    choice.providerId === prompt.provider && choice.model === prompt.model;
                  const active = choice.key === selectedKey;
                  return (
                    <button
                      key={choice.key}
                      type="button"
                      onClick={() => setSelectedKey(choice.key)}
                      className={`w-full px-3 py-2 rounded-[var(--radius-sm)] text-left flex items-center justify-between gap-2 transition-all ${
                        active
                          ? 'glass-neu-tile-active text-[var(--foreground)] font-medium'
                          : 'glass-tile text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <ProviderIcon providerId={choice.providerId} size={14} />
                        <span className="truncate">{choice.providerName}</span>
                        <span className="font-mono text-[11px] opacity-80 truncate">
                          {choice.model}
                        </span>
                      </span>
                      {isSame && (
                        <span className="font-mono text-[10px] text-[var(--warning)] shrink-0">
                          Exhausted
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-medium text-[var(--muted-foreground)]">
              Optional handoff note
            </label>
            <input
              type="text"
              value={steeringNote}
              onChange={(ev) => setSteeringNote(ev.target.value)}
              placeholder="e.g. Skip tests for now and finish the API handler"
              className="w-full h-8 px-3 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />
          </div>

          {prompt.source === 'canvas' && (
            <label className="flex items-center gap-2 text-[11.5px] text-[var(--foreground)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={applyToRest}
                onChange={(ev) => setApplyToRest(ev.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>Use selected model for the rest of this flow run</span>
            </label>
          )}
        </div>

        <div className="px-5 py-3.5 bg-white/[0.02] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={handlePause}
            className="h-8 px-3.5 rounded-[var(--radius-sm)] glass-pill text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1.5"
          >
            <Pause size={12} />
            <span>Pause &amp; Save</span>
          </button>
          <button
            type="button"
            disabled={!chosen}
            onClick={handleContinue}
            className="h-8 px-4 rounded-[var(--radius-sm)] glass-gem text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40"
          >
            <span>Continue</span>
            <ArrowRight size={12} />
          </button>
        </div>
      </div>
    </div>
  );
}
