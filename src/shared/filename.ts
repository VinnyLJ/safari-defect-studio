import type { CaptureAsset, CaptureSession, FilenameConfig } from './types';

export const FILENAME_TOKENS = [
  '{title}',
  '{host}',
  '{url}',
  '{preset}',
  '{size}',
  '{date}',
  '{timestamp}',
  '{session}',
  '{folder}',
  '{tags}',
  '{index}'
] as const;

export function sanitizeFolderName(name: string, separator: '-' | '_' = '-'): string {
  const cleaned = sanitizeSegment(name, separator);
  return cleaned || 'folder';
}

/**
 * Strips protocol, optional query/hash, and filesystem-unsafe characters.
 */
export function sanitizeSegment(input: string, separator: '-' | '_' = '-'): string {
  const sep = separator === '_' ? '_' : '-';
  const reCollapse = new RegExp(`[${sep}]+`, 'g');
  const reTrim = new RegExp(`^[${sep}.]+|[${sep}.]+$`, 'g');

  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"/\\|?*#%&{}=+`'!,;@[\]()]+/g, sep)
    .replace(/\s+/g, sep)
    .replace(reCollapse, sep)
    .replace(reTrim, '');
}

/**
 * Strips query string and fragment from a URL for cleaner/safer display or filenames.
 */
export function cleanUrl(rawUrl: string, stripQueryParams: boolean): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (stripQueryParams) {
      parsed.search = '';
      parsed.hash = '';
    }
    return parsed.toString();
  } catch {
    if (stripQueryParams) {
      return trimmed.split(/[?#]/)[0] ?? trimmed;
    }
    return trimmed;
  }
}

export function formatUrlForFilename(
  rawUrl: string,
  mode: 'host' | 'host-path',
  stripQueryParams: boolean,
  separator: '-' | '_'
): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const host = parsed.host;
    if (mode === 'host') {
      return sanitizeSegment(host, separator);
    }
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    const query = stripQueryParams ? '' : parsed.search;
    return sanitizeSegment(`${host}${path}${query}`, separator);
  } catch {
    const stripped = stripQueryParams ? (trimmed.split(/[?#]/)[0] ?? '') : trimmed;
    const withoutProto = stripped.replace(/^[a-zA-Z]+:\/\//, '');
    return sanitizeSegment(withoutProto, separator);
  }
}

function formatDateParts(isoOrMs: string | number): { date: string; timestamp: string } {
  const d = new Date(isoOrMs);
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${valid.getFullYear()}-${pad(valid.getMonth() + 1)}-${pad(valid.getDate())}`;
  const time = `${pad(valid.getHours())}${pad(valid.getMinutes())}${pad(valid.getSeconds())}`;
  return { date, timestamp: `${date}_${time}` };
}

function clampBaseLength(base: string, maxLen: number, separator: '-' | '_'): string {
  const safeMax = Math.max(12, Math.min(180, Math.round(maxLen || 160)));
  if (base.length <= safeMax) return base;
  const reTrim = new RegExp(`[${separator}.]+$`);
  return base.slice(0, safeMax).replace(reTrim, '');
}

export interface BuildFilenameOptions {
  index?: number;
  sizeTag?: string;
  folderName?: string;
}

export function buildCaptureFilename(
  asset: Pick<CaptureAsset, 'name' | 'width' | 'height' | 'metadata' | 'createdAt'> & { tags?: string[] },
  session: Pick<CaptureSession, 'name'> | null | undefined,
  config: FilenameConfig,
  extension: string,
  options: BuildFilenameOptions = {}
): string {
  const sep = config.separator === '_' ? '_' : '-';
  const extClean = extension.replace(/^\.+/, '').toLowerCase() || 'png';
  const { date, timestamp } = formatDateParts(asset.metadata.capturedAt || asset.createdAt);

  const vw = asset.metadata.viewportWidth || asset.width;
  const vh = asset.metadata.viewportHeight || asset.height;
  const sizeStr = options.sizeTag
    ? sanitizeSegment(options.sizeTag, sep)
    : vw > 0 && vh > 0
      ? `${Math.round(vw)}x${Math.round(vh)}`
      : '';

  const titleSeg = sanitizeSegment(asset.metadata.title || '', sep);
  const hostSeg = formatUrlForFilename(asset.metadata.url || '', 'host', config.stripQueryParams, sep);
  const urlSeg = formatUrlForFilename(asset.metadata.url || '', 'host-path', config.stripQueryParams, sep);
  const presetSeg = sanitizeSegment(asset.metadata.presetName || '', sep);
  const sessionSeg = sanitizeSegment(session?.name || '', sep);
  const folderSeg = sanitizeSegment(options.folderName || '', sep);
  const tagsSeg = sanitizeSegment((asset.tags ?? []).join(sep), sep);
  const indexSeg = options.index !== undefined ? String(options.index).padStart(2, '0') : '';

  let rawBase = '';

  if (config.useCustomPattern && config.customPattern.trim()) {
    const tokenMap: Record<string, string> = {
      '{title}': titleSeg,
      '{host}': hostSeg,
      '{url}': urlSeg,
      '{preset}': presetSeg,
      '{size}': sizeStr,
      '{date}': date,
      '{timestamp}': timestamp,
      '{session}': sessionSeg,
      '{folder}': folderSeg,
      '{tags}': tagsSeg,
      '{index}': indexSeg
    };
    let replaced = config.customPattern;
    for (const [token, value] of Object.entries(tokenMap)) {
      replaced = replaced.replaceAll(token, value);
    }
    rawBase = sanitizeSegment(replaced, sep);
  } else {
    const parts: string[] = [];
    if (options.index !== undefined && indexSeg) {
      parts.push(indexSeg);
    }
    if (config.includeUrl !== 'none') {
      const u = config.includeUrl === 'host-path' ? urlSeg : hostSeg;
      if (u) parts.push(u);
    }
    if (config.includeTitle && titleSeg) {
      parts.push(titleSeg);
    }
    if (config.includePreset && presetSeg) {
      parts.push(presetSeg);
    }
    if (config.includeSize && sizeStr) {
      parts.push(sizeStr);
    }
    if (config.includeTimestamp) {
      parts.push(timestamp);
    }
    rawBase = parts.join(sep);
  }

  if (!rawBase) {
    rawBase = sanitizeSegment(asset.name || 'capture', sep) || 'capture';
  }

  const clamped = clampBaseLength(rawBase, config.maxBaseLength, sep);
  const finalBase = clamped && !/^\.+$/.test(clamped) ? clamped : 'capture';
  return `${finalBase}.${extClean}`;
}

export function deduplicateFilename(filename: string, used: Set<string>): string {
  const lower = filename.toLowerCase();
  if (!used.has(lower)) {
    used.add(lower);
    return filename;
  }

  const lastDot = filename.lastIndexOf('.');
  const base = lastDot > 0 ? filename.slice(0, lastDot) : filename;
  const ext = lastDot > 0 ? filename.slice(lastDot) : '';

  let counter = 2;
  while (counter < 10000) {
    const candidate = `${base}-${counter}${ext}`;
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase());
      return candidate;
    }
    counter++;
  }
  return `${base}-${Date.now()}${ext}`;
}

export function previewFilename(config: FilenameConfig): string {
  const sampleAsset = {
    name: 'Desktop Capture',
    width: 2880,
    height: 1800,
    createdAt: Date.parse('2026-12-24T14:30:12Z'),
    metadata: {
      url: 'https://app.example.com/checkout/payment?session=secret123#step2',
      title: 'Checkout — Order Review',
      capturedAt: '2026-12-24T14:30:12Z',
      viewportWidth: 1440,
      viewportHeight: 900,
      dpr: 2,
      userAgent: 'Safari',
      presetName: 'Desktop',
      mode: 'matrix' as const
    }
  };
  return buildCaptureFilename(sampleAsset, { name: 'Sprint 42 QA' }, config, 'png', { index: 1 });
}
