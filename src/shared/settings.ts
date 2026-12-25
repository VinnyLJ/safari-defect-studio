import { ext } from './browser-api';
import { DEFAULT_FILENAME_CONFIG, DEFAULT_SETTINGS, DEFAULT_STAMP_CONFIG } from './presets';
import type { ExtensionSettings } from './types';

const STORAGE_KEY = 'defect_studio_settings_v1';

function mergeSettings(raw: Partial<ExtensionSettings> | undefined): ExtensionSettings {
  if (!raw) return structuredClone(DEFAULT_SETTINGS);
  return {
    viewportPresets:
      Array.isArray(raw.viewportPresets) && raw.viewportPresets.length > 0
        ? raw.viewportPresets
        : structuredClone(DEFAULT_SETTINGS.viewportPresets),
    exportPresets:
      Array.isArray(raw.exportPresets) && raw.exportPresets.length > 0
        ? raw.exportPresets
        : structuredClone(DEFAULT_SETTINGS.exportPresets),
    matrixCaptureMode: raw.matrixCaptureMode === 'fullpage' ? 'fullpage' : 'visible',
    matrixSettleMs:
      typeof raw.matrixSettleMs === 'number' && raw.matrixSettleMs >= 100
        ? Math.min(3000, Math.round(raw.matrixSettleMs))
        : DEFAULT_SETTINGS.matrixSettleMs,
    stamp: {
      ...DEFAULT_STAMP_CONFIG,
      ...(raw.stamp ?? {})
    },
    filename: {
      ...DEFAULT_FILENAME_CONFIG,
      ...(raw.filename ?? {})
    },
    theme: raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : 'system'
  };
}

export async function loadSettings(): Promise<ExtensionSettings> {
  try {
    const res = await ext.storage.local.get<Record<string, Partial<ExtensionSettings>>>(STORAGE_KEY);
    return mergeSettings(res?.[STORAGE_KEY]);
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export async function saveSettings(partial: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const current = await loadSettings();
  const next: ExtensionSettings = mergeSettings({
    ...current,
    ...partial,
    stamp: partial.stamp ? { ...current.stamp, ...partial.stamp } : current.stamp,
    filename: partial.filename ? { ...current.filename, ...partial.filename } : current.filename
  });
  await ext.storage.local.set({ [STORAGE_KEY]: next });
  return next;
}

const ACTIVE_SESSION_KEY = 'defect_studio_active_session_id';

export async function getActiveSessionId(): Promise<string | null> {
  try {
    const res = await ext.storage.local.get<Record<string, string | undefined>>(ACTIVE_SESSION_KEY);
    return res?.[ACTIVE_SESSION_KEY] ?? null;
  } catch {
    return null;
  }
}

export async function setActiveSessionId(sessionId: string): Promise<void> {
  try {
    await ext.storage.local.set({ [ACTIVE_SESSION_KEY]: sessionId });
  } catch {
    // ignore storage errors in restricted contexts
  }
}
