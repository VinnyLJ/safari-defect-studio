import { cleanUrl } from '../shared/filename';
import type {
  AnnotationItem,
  CaptureAsset,
  CropRect,
  Point,
  StampConfig
} from '../shared/types';

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export class HistoryStack<T> {
  private past: T[] = [];
  private future: T[] = [];
  private readonly maxDepth: number;

  constructor(maxDepth = 50) {
    this.maxDepth = maxDepth;
  }

  push(snapshot: T): void {
    this.past.push(structuredClone(snapshot));
    if (this.past.length > this.maxDepth) {
      this.past.shift();
    }
    this.future = [];
  }

  undo(current: T): T | null {
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(structuredClone(current));
    return structuredClone(prev);
  }

  redo(current: T): T | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(structuredClone(current));
    return structuredClone(next);
  }

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  clear(): void {
    this.past = [];
    this.future = [];
  }
}

export function normalizeRect(x1: number, y1: number, x2: number, y2: number): CropRect {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1)
  };
}

export function clampCropRect(rect: CropRect, maxW: number, maxH: number): CropRect {
  const x = Math.max(0, Math.min(maxW - 1, Math.round(rect.x)));
  const y = Math.max(0, Math.min(maxH - 1, Math.round(rect.y)));
  const width = Math.max(1, Math.min(maxW - x, Math.round(rect.width)));
  const height = Math.max(1, Math.min(maxH - y, Math.round(rect.height)));
  return { x, y, width, height };
}

export function getAnnotationBounds(item: AnnotationItem): Bounds {
  switch (item.type) {
    case 'arrow': {
      const r = normalizeRect(item.x1, item.y1, item.x2, item.y2);
      const pad = Math.max(10, item.strokeWidth * 2);
      return { x: r.x - pad, y: r.y - pad, width: r.width + pad * 2, height: r.height + pad * 2 };
    }
    case 'rect':
    case 'ellipse':
    case 'blur':
      return { x: item.x, y: item.y, width: item.width, height: item.height };
    case 'pen':
    case 'highlighter': {
      if (item.points.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
      let minX = item.points[0].x;
      let maxX = minX;
      let minY = item.points[0].y;
      let maxY = minY;
      for (const p of item.points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      const pad = Math.max(6, item.strokeWidth);
      return { x: minX - pad, y: minY - pad, width: maxX - minX + pad * 2, height: maxY - minY + pad * 2 };
    }
    case 'callout':
      return { x: item.x - item.size, y: item.y - item.size, width: item.size * 2, height: item.size * 2 };
    case 'text': {
      const estW = Math.max(60, item.text.length * item.fontSize * 0.6 + 20);
      const estH = item.fontSize * 1.6 + 10;
      return { x: item.x, y: item.y, width: estW, height: estH };
    }
  }
}

function pointToSegmentDist(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hitTestAnnotation(item: AnnotationItem, pt: Point, tolerance = 8): boolean {
  switch (item.type) {
    case 'callout':
      return Math.hypot(pt.x - item.x, pt.y - item.y) <= item.size + tolerance;
    case 'arrow':
      return pointToSegmentDist(pt.x, pt.y, item.x1, item.y1, item.x2, item.y2) <= Math.max(tolerance, item.strokeWidth + 4);
    case 'pen':
    case 'highlighter':
      for (let i = 1; i < item.points.length; i++) {
        const a = item.points[i - 1];
        const b = item.points[i];
        if (pointToSegmentDist(pt.x, pt.y, a.x, a.y, b.x, b.y) <= Math.max(tolerance, item.strokeWidth)) {
          return true;
        }
      }
      return false;
    case 'rect':
    case 'ellipse':
    case 'blur':
    case 'text': {
      const b = getAnnotationBounds(item);
      return (
        pt.x >= b.x - tolerance &&
        pt.x <= b.x + b.width + tolerance &&
        pt.y >= b.y - tolerance &&
        pt.y <= b.y + b.height + tolerance
      );
    }
  }
}

export function translateAnnotation(item: AnnotationItem, dx: number, dy: number): AnnotationItem {
  switch (item.type) {
    case 'arrow':
      return { ...item, x1: item.x1 + dx, y1: item.y1 + dy, x2: item.x2 + dx, y2: item.y2 + dy };
    case 'rect':
    case 'ellipse':
    case 'blur':
    case 'callout':
    case 'text':
      return { ...item, x: item.x + dx, y: item.y + dy };
    case 'pen':
    case 'highlighter':
      return { ...item, points: item.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
  }
}

export function resolveEffectiveStamp(
  globalStamp: StampConfig,
  override?: Partial<StampConfig> | null
): StampConfig {
  if (!override) return globalStamp;
  return { ...globalStamp, ...override };
}

export function truncateMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars || maxChars < 8) return text;
  const keepEnd = Math.floor((maxChars - 3) * 0.35);
  const keepStart = maxChars - 3 - keepEnd;
  return `${text.slice(0, keepStart)}...${text.slice(text.length - keepEnd)}`;
}

export function buildStampLines(asset: CaptureAsset, stamp: StampConfig): string[] {
  if (!stamp.enabled) return [];
  const lines: string[] = [];
  if (stamp.showTitle && asset.metadata.title?.trim()) {
    lines.push(asset.metadata.title.trim());
  }
  const secondParts: string[] = [];
  if (stamp.showUrl && asset.metadata.url?.trim()) {
    secondParts.push(cleanUrl(asset.metadata.url, stamp.stripQueryParams));
  }
  if (stamp.showViewport && asset.metadata.viewportWidth > 0) {
    secondParts.push(
      `${asset.metadata.presetName ? `${asset.metadata.presetName} ` : ''}${asset.metadata.viewportWidth}×${asset.metadata.viewportHeight}`
    );
  }
  if (stamp.showTimestamp && asset.metadata.capturedAt) {
    const d = new Date(asset.metadata.capturedAt);
    if (!Number.isNaN(d.getTime())) {
      secondParts.push(d.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }));
    }
  }
  if (secondParts.length > 0) {
    lines.push(secondParts.join('  •  '));
  }
  return lines;
}

export interface StampLayout {
  extraTop: number;
  extraBottom: number;
  canvasWidth: number;
  canvasHeight: number;
  imageOffsetY: number;
  fontSizePx: number;
  lineHeightPx: number;
  padX: number;
  padY: number;
  box: Bounds;
  align: 'left' | 'right';
}

export function computeStampLayout(
  imgW: number,
  imgH: number,
  dpr: number,
  stamp: StampConfig,
  lineCount: number
): StampLayout {
  const baseScale = Math.max(1, Math.min(3, dpr || 1));
  const sizeFactor = stamp.fontSize === 'sm' ? 0.85 : stamp.fontSize === 'lg' ? 1.2 : 1;
  const fontSizePx = Math.round(12 * baseScale * sizeFactor);
  const lineHeightPx = Math.round(fontSizePx * 1.38);
  const padX = Math.round(12 * baseScale * sizeFactor);
  const padY = Math.round(7 * baseScale * sizeFactor);
  const margin = Math.round(12 * baseScale);

  const isTop = stamp.corner === 'top-left' || stamp.corner === 'top-right';
  const isRight = stamp.corner === 'top-right' || stamp.corner === 'bottom-right';
  const align: 'left' | 'right' = isRight ? 'right' : 'left';

  if (!stamp.enabled || lineCount === 0) {
    return {
      extraTop: 0,
      extraBottom: 0,
      canvasWidth: imgW,
      canvasHeight: imgH,
      imageOffsetY: 0,
      fontSizePx,
      lineHeightPx,
      padX,
      padY,
      box: { x: 0, y: 0, width: 0, height: 0 },
      align
    };
  }

  const contentH = lineCount * lineHeightPx + padY * 2;

  if (stamp.placement === 'outside-bar') {
    const extraTop = isTop ? contentH : 0;
    const extraBottom = isTop ? 0 : contentH;
    const barY = isTop ? 0 : imgH;
    return {
      extraTop,
      extraBottom,
      canvasWidth: imgW,
      canvasHeight: imgH + extraTop + extraBottom,
      imageOffsetY: extraTop,
      fontSizePx,
      lineHeightPx,
      padX,
      padY,
      box: { x: 0, y: barY, width: imgW, height: contentH },
      align
    };
  }

  // Overlay pill inside the selected corner
  const maxBoxW = Math.max(120, imgW - margin * 2);
  const pillH = Math.min(contentH, imgH);
  const boxY = isTop ? margin : Math.max(margin, imgH - margin - pillH);
  const boxX = isRight ? Math.max(margin, imgW - margin - maxBoxW) : margin;

  return {
    extraTop: 0,
    extraBottom: 0,
    canvasWidth: imgW,
    canvasHeight: imgH,
    imageOffsetY: 0,
    fontSizePx,
    lineHeightPx,
    padX,
    padY,
    box: { x: boxX, y: boxY, width: maxBoxW, height: pillH },
    align
  };
}
