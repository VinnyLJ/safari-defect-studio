import type {
  ExportSizePreset,
  ExtensionSettings,
  FilenameConfig,
  RecordingPreset,
  StampConfig,
  ViewportPreset
} from './types';

export const DEFAULT_VIEWPORT_PRESETS: ViewportPreset[] = [
  { id: 'mobile-s', name: 'Mobile S', width: 375, height: 812, category: 'mobile', enabledByDefault: true },
  { id: 'mobile-l', name: 'Mobile L', width: 430, height: 932, category: 'mobile', enabledByDefault: false },
  { id: 'tablet', name: 'Tablet', width: 768, height: 1024, category: 'tablet', enabledByDefault: true },
  { id: 'laptop', name: 'Laptop', width: 1280, height: 800, category: 'desktop', enabledByDefault: false },
  { id: 'desktop', name: 'Desktop', width: 1440, height: 900, category: 'desktop', enabledByDefault: true },
  { id: 'wide', name: 'Wide', width: 1920, height: 1080, category: 'desktop', enabledByDefault: false }
];

export const DEFAULT_RECORDING_PRESETS: RecordingPreset[] = [
  { id: 'rec-native', name: 'Native' },
  { id: 'rec-1080p', name: '1080p (1920×1080)', width: 1920, height: 1080 },
  { id: 'rec-720p', name: '720p (1280×720)', width: 1280, height: 720 },
  { id: 'rec-mobile', name: 'Mobile (390×844)', width: 390, height: 844 }
];

export const DEFAULT_EXPORT_PRESETS: ExportSizePreset[] = [
  { id: 'exp-original', name: 'Original (Native DPR)', format: 'png' },
  { id: 'exp-1x', name: '1x Logical', scale: 1, format: 'png' },
  { id: 'exp-jira', name: 'Jira (max 1280px)', maxWidth: 1280, format: 'png' },
  { id: 'exp-slack', name: 'Slack (max 800px)', maxWidth: 800, format: 'png' },
  { id: 'exp-thumb', name: 'Thumbnail (400px)', maxWidth: 400, format: 'jpeg', quality: 0.85 }
];

export const DEFAULT_STAMP_CONFIG: StampConfig = {
  enabled: true,
  showTitle: true,
  showUrl: true,
  stripQueryParams: true,
  showViewport: false,
  showTimestamp: false,
  corner: 'bottom-left',
  placement: 'overlay',
  theme: 'dark',
  fontSize: 'md'
};

export const DEFAULT_FILENAME_CONFIG: FilenameConfig = {
  useCustomPattern: false,
  customPattern: '{host}_{title}_{size}_{date}',
  includeTitle: true,
  includeUrl: 'host',
  stripQueryParams: true,
  includeSize: true,
  includePreset: true,
  includeTimestamp: false,
  separator: '-',
  maxBaseLength: 160
};

export const DEFAULT_SETTINGS: ExtensionSettings = {
  viewportPresets: DEFAULT_VIEWPORT_PRESETS,
  exportPresets: DEFAULT_EXPORT_PRESETS,
  matrixCaptureMode: 'visible',
  matrixSettleMs: 450,
  stamp: DEFAULT_STAMP_CONFIG,
  filename: DEFAULT_FILENAME_CONFIG,
  theme: 'system'
};

export interface AdjustedWindowSize {
  width: number;
  height: number;
  clampedByScreen: boolean;
}

/**
 * Compensates for macOS Safari window chrome (toolbar + borders) so that the
 * inner viewport closely matches targetW × targetH, flagging screen clamping.
 */
export function computeAdjustedWindowSize(
  targetW: number,
  targetH: number,
  outerW: number,
  outerH: number,
  innerW: number,
  innerH: number,
  availW: number,
  availH: number
): AdjustedWindowSize {
  const chromeW = Math.max(0, Math.round(outerW - innerW));
  const chromeH = Math.max(0, Math.round(outerH - innerH));
  const desiredW = Math.round(targetW) + chromeW;
  const desiredH = Math.round(targetH) + chromeH;

  const maxW = availW > 0 ? Math.floor(availW) : desiredW;
  const maxH = availH > 0 ? Math.floor(availH) : desiredH;

  const width = Math.max(240, Math.min(desiredW, maxW));
  const height = Math.max(240, Math.min(desiredH, maxH));
  const clampedByScreen = width < desiredW || height < desiredH;

  return { width, height, clampedByScreen };
}

/**
 * Calculates target export pixel dimensions for a given source image, DPR, and export preset.
 */
export function computeExportDimensions(
  srcW: number,
  srcH: number,
  dpr: number,
  preset: ExportSizePreset
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(srcW));
  const safeH = Math.max(1, Math.round(srcH));
  const safeDpr = dpr > 0 ? dpr : 1;

  let targetW = safeW;
  let targetH = safeH;

  if (preset.scale !== undefined && preset.scale > 0) {
    const ratio = preset.scale / safeDpr;
    if (ratio < 1) {
      targetW = Math.max(1, Math.round(safeW * ratio));
      targetH = Math.max(1, Math.round(safeH * ratio));
    }
  }

  if (preset.maxWidth !== undefined && preset.maxWidth > 0 && targetW > preset.maxWidth) {
    const ratio = preset.maxWidth / targetW;
    targetW = Math.max(1, Math.round(preset.maxWidth));
    targetH = Math.max(1, Math.round(targetH * ratio));
  }

  return { width: targetW, height: targetH };
}
