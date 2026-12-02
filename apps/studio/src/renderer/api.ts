// Access to the preload API. When the renderer runs without the Phantom Studio preload (for example opened in a
// plain browser), there is no backend: every operation reports BACKEND_UNAVAILABLE instead of pretending to work.
import { STUDIO_API_KEYS, type StudioApi } from '../shared/ipc.ts';

declare global {
  interface Window {
    readonly phantomStudio?: StudioApi;
  }
}

export function isStudioApi(value: unknown): value is StudioApi {
  if (typeof value !== 'object' || value === null) return false;
  return STUDIO_API_KEYS.every((key) => typeof (value as Record<string, unknown>)[key] === 'function');
}

export function resolveStudioApi(): StudioApi | null {
  const candidate = typeof window === 'undefined' ? undefined : window.phantomStudio;
  return isStudioApi(candidate) ? candidate : null;
}
