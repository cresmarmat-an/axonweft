import type { ProjectConfig, ProviderDetection } from '../types/domain';

export function isProviderConnected(provider: ProviderDetection): boolean {
  return Boolean(
    provider.enabled &&
      provider.installed &&
      provider.authenticated &&
      provider.models.length > 0
  );
}

export function getConnectedProviders(providers: ProviderDetection[]): ProviderDetection[] {
  return providers.filter(isProviderConnected);
}

export interface ResolvedModelSelection {
  provider: ProviderDetection | null;
  providerId: string;
  model: string;
  connected: boolean;
}

/*
    Resolve the active provider and model strictly against connected CLIs and
    the live models they report, falling back to the first connected CLI model
    when the saved selection is unset or no longer offered.
*/
export function resolveActiveModelSelection(
  providers: ProviderDetection[],
  config: ProjectConfig | null
): ResolvedModelSelection {
  const connected = getConnectedProviders(providers);
  if (config) {
    const matched = connected.find((p) => p.id === config.defaultProvider);
    if (matched) {
      if (config.defaultModel && matched.models.includes(config.defaultModel)) {
        return {
          provider: matched,
          providerId: matched.id,
          model: config.defaultModel,
          connected: true,
        };
      }
      return {
        provider: matched,
        providerId: matched.id,
        model: matched.models[0],
        connected: true,
      };
    }
  }

  if (connected.length > 0) {
    return {
      provider: connected[0],
      providerId: connected[0].id,
      model: connected[0].models[0],
      connected: true,
    };
  }

  return {
    provider: null,
    providerId: config?.defaultProvider ?? '',
    model: '',
    connected: false,
  };
}

export function computeConfigModelReconciliation(
  providers: ProviderDetection[],
  config: ProjectConfig | null
): { defaultProvider: string; defaultModel: string } | null {
  if (!config) return null;
  const resolved = resolveActiveModelSelection(providers, config);
  if (!resolved.connected) return null;
  if (
    config.defaultProvider === resolved.providerId &&
    config.defaultModel === resolved.model
  ) {
    return null;
  }
  return {
    defaultProvider: resolved.providerId,
    defaultModel: resolved.model,
  };
}
