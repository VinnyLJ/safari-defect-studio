import type { AnnotationItem, CaptureAsset, StampConfig } from '../shared/types';
import {
  buildStampLines,
  clampCropRect,
  computeStampLayout,
  getAnnotationBounds,
  resolveEffectiveStamp,
  truncateMiddle
} from './canvas-geometry';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawPixelateBlur(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLCanvasElement | ImageBitmap,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  pixelSize: number
): void {
  if (dw <= 2 || dh <= 2) return;
  const block = Math.max(4, Math.min(40, pixelSize || 14));
  const tinyW = Math.max(1, Math.round(dw / block));
  const tinyH = Math.max(1, Math.round(dh / block));
  const off = document.createElement('canvas');
  off.width = tinyW;
  off.height = tinyH;
  const octx = off.getContext('2d');
  if (!octx) return;
  octx.drawImage(source, sx, sy, sw, sh, 0, 0, tinyW, tinyH);

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  drawRoundedRect(ctx, dx, dy, dw, dh, 4);
  ctx.clip();
  ctx.drawImage(off, 0, 0, tinyW, tinyH, dx, dy, dw, dh);
  ctx.restore();
}

function drawAnnotation(
  ctx: CanvasRenderingContext2D,
  item: AnnotationItem,
  sourceImage: HTMLImageElement | ImageBitmap,
  cropOffsetX: number,
  cropOffsetY: number,
  isSelected: boolean
): void {
  ctx.save();
  switch (item.type) {
    case 'blur': {
      drawPixelateBlur(
        ctx,
        sourceImage,
        cropOffsetX + item.x,
        cropOffsetY + item.y,
        item.width,
        item.height,
        item.x,
        item.y,
        item.width,
        item.height,
        item.pixelSize
      );
      break;
    }
    case 'arrow': {
      const angle = Math.atan2(item.y2 - item.y1, item.x2 - item.x1);
      const head = Math.max(14, item.strokeWidth * 3.8);
      ctx.strokeStyle = item.color;
      ctx.fillStyle = item.color;
      ctx.lineWidth = item.strokeWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(item.x1, item.y1);
      ctx.lineTo(
        item.x2 - Math.cos(angle) * head * 0.55,
        item.y2 - Math.sin(angle) * head * 0.55
      );
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(item.x2, item.y2);
      ctx.lineTo(item.x2 - head * Math.cos(angle - Math.PI / 6), item.y2 - head * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(item.x2 - head * Math.cos(angle + Math.PI / 6), item.y2 - head * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'rect': {
      ctx.strokeStyle = item.color;
      ctx.lineWidth = item.strokeWidth;
      if (item.fill) {
        ctx.fillStyle = item.fill;
        drawRoundedRect(ctx, item.x, item.y, item.width, item.height, 6);
        ctx.fill();
      }
      drawRoundedRect(ctx, item.x, item.y, item.width, item.height, 6);
      ctx.stroke();
      break;
    }
    case 'ellipse': {
      ctx.strokeStyle = item.color;
      ctx.lineWidth = item.strokeWidth;
      ctx.beginPath();
      ctx.ellipse(
        item.x + item.width / 2,
        item.y + item.height / 2,
        Math.abs(item.width / 2),
        Math.abs(item.height / 2),
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
      break;
    }
    case 'pen':
    case 'highlighter': {
      if (item.points.length < 2) break;
      ctx.strokeStyle = item.color;
      ctx.lineWidth = item.strokeWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (item.type === 'highlighter') {
        ctx.globalAlpha = 0.36;
      }
      ctx.beginPath();
      ctx.moveTo(item.points[0].x, item.points[0].y);
      for (let i = 1; i < item.points.length - 1; i++) {
        const midX = (item.points[i].x + item.points[i + 1].x) / 2;
        const midY = (item.points[i].y + item.points[i + 1].y) / 2;
        ctx.quadraticCurveTo(item.points[i].x, item.points[i].y, midX, midY);
      }
      const last = item.points[item.points.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
      break;
    }
    case 'callout': {
      const r = item.size;
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = Math.max(6, r * 0.35);
      ctx.shadowOffsetY = 2;
      ctx.beginPath();
      ctx.arc(item.x, item.y, r, 0, Math.PI * 2);
      ctx.fillStyle = item.color;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = Math.max(2.5, r * 0.16);
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 ${Math.round(r * 1.15)}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(item.number), item.x, item.y + 0.5);
      break;
    }
    case 'text': {
      const fs = item.fontSize;
      ctx.font = `600 ${fs}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      const metrics = ctx.measureText(item.text || 'Note');
      const padX = Math.round(fs * 0.55);
      const padY = Math.round(fs * 0.32);
      const w = metrics.width + padX * 2;
      const h = fs * 1.3 + padY * 2;
      ctx.shadowColor = 'rgba(0,0,0,0.28)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = item.color;
      drawRoundedRect(ctx, item.x, item.y, w, h, Math.round(fs * 0.38));
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.text || 'Note', item.x + padX, item.y + h / 2 + 0.5);
      break;
    }
  }

  if (isSelected) {
    const b = getAnnotationBounds(item);
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = '#4f46e5';
    ctx.lineWidth = 2;
    ctx.strokeRect(b.x - 4, b.y - 4, b.width + 8, b.height + 8);
  }
  ctx.restore();
}

function drawCornerStamp(
  ctx: CanvasRenderingContext2D,
  asset: CaptureAsset,
  stamp: StampConfig,
  imgW: number,
  imgH: number
): ReturnType<typeof computeStampLayout> {
  const lines = buildStampLines(asset, stamp);
  const layout = computeStampLayout(imgW, imgH, asset.metadata.dpr || 1, stamp, lines.length);
  if (!stamp.enabled || lines.length === 0) return layout;

  const isDark =
    stamp.theme === 'dark' ||
    (stamp.theme === 'auto' &&
      (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches
        ? false
        : true));

  const bg =
    stamp.placement === 'outside-bar'
      ? isDark
        ? '#0f172a'
        : '#f1f5f9'
      : isDark
        ? 'rgba(15, 23, 42, 0.86)'
        : 'rgba(255, 255, 255, 0.92)';
  const fgPrimary = isDark ? '#f8fafc' : '#0f172a';
  const fgSecondary = isDark ? '#cbd5e1' : '#475569';
  const borderCol = isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.16)';

  ctx.save();
  const maxTextW = layout.box.width - layout.padX * 2;
  const maxChars = Math.max(20, Math.floor(maxTextW / (layout.fontSizePx * 0.56)));
  const displayLines = lines.map((line) => truncateMiddle(line, maxChars));

  let pillX = layout.box.x;
  let pillW = layout.box.width;

  if (stamp.placement === 'overlay') {
    let widest = 0;
    displayLines.forEach((line, i) => {
      ctx.font =
        i === 0 && stamp.showTitle
          ? `600 ${layout.fontSizePx}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`
          : `500 ${Math.round(layout.fontSizePx * 0.92)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      widest = Math.max(widest, ctx.measureText(line).width);
    });
    pillW = Math.min(layout.box.width, Math.ceil(widest + layout.padX * 2));
    if (layout.align === 'right') {
      pillX = layout.box.x + (layout.box.width - pillW);
    }

    drawRoundedRect(ctx, pillX, layout.box.y, pillW, layout.box.height, Math.round(8 * Math.max(1, asset.metadata.dpr / 1.5)));
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.lineWidth = Math.max(1, asset.metadata.dpr * 0.6);
    ctx.strokeStyle = borderCol;
    ctx.stroke();
  } else {
    ctx.fillStyle = bg;
    ctx.fillRect(0, layout.box.y, imgW, layout.box.height);
    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 1;
    const ruleY = stamp.corner.startsWith('top') ? layout.box.height - 0.5 : layout.box.y + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, ruleY);
    ctx.lineTo(imgW, ruleY);
    ctx.stroke();
  }

  ctx.textBaseline = 'middle';
  ctx.textAlign = layout.align;
  const textX =
    layout.align === 'right'
      ? (stamp.placement === 'overlay' ? pillX + pillW - layout.padX : imgW - layout.padX)
      : (stamp.placement === 'overlay' ? pillX + layout.padX : layout.padX);

  displayLines.forEach((line, i) => {
    const isTitle = i === 0 && stamp.showTitle;
    ctx.font = isTitle
      ? `600 ${layout.fontSizePx}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`
      : `500 ${Math.round(layout.fontSizePx * 0.92)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillStyle = isTitle ? fgPrimary : fgSecondary;
    const y = layout.box.y + layout.padY + layout.lineHeightPx * i + layout.lineHeightPx / 2;
    ctx.fillText(line, textX, y);
  });

  ctx.restore();
  return layout;
}

export interface RenderOptions {
  selectedId?: string | null;
  includeStamp?: boolean;
  includeAnnotations?: boolean;
}

/**
 * Renders an asset (with optional crop, vector annotations, blur redactions,
 * and corner URL/title stamp) onto a target canvas. Resizes the canvas to match.
 */
export function renderAssetToCanvas(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement | ImageBitmap,
  asset: CaptureAsset,
  globalStamp: StampConfig,
  options: RenderOptions = {}
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const srcW = image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  const srcH = image instanceof HTMLImageElement ? image.naturalHeight : image.height;
  const crop = asset.crop ? clampCropRect(asset.crop, srcW, srcH) : { x: 0, y: 0, width: srcW, height: srcH };

  const stamp = resolveEffectiveStamp(globalStamp, asset.stampOverride);
  const lines = options.includeStamp === false ? [] : buildStampLines(asset, stamp);
  const layout = computeStampLayout(
    crop.width,
    crop.height,
    asset.metadata.dpr || 1,
    stamp,
    lines.length
  );

  canvas.width = Math.max(1, layout.canvasWidth);
  canvas.height = Math.max(1, layout.canvasHeight);

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(0, layout.imageOffsetY);
  ctx.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);

  if (options.includeAnnotations !== false) {
    for (const item of asset.annotations) {
      drawAnnotation(ctx, item, image, crop.x, crop.y, item.id === options.selectedId);
    }
  }
  ctx.restore();

  if (options.includeStamp !== false && stamp.enabled && lines.length > 0) {
    drawCornerStamp(ctx, asset, stamp, crop.width, crop.height);
  }
}

/**
 * Generates a side-by-side responsive viewport comparison sheet PNG canvas.
 */
export function renderComparisonSheet(
  items: Array<{ asset: CaptureAsset; image: HTMLImageElement | ImageBitmap }>,
  title: string,
  globalStamp: StampConfig
): HTMLCanvasElement {
  const gap = 36;
  const pad = 44;
  const headerH = 92;
  const cardLabelH = 44;
  const maxColH = 920;

  const rendered = items.map(({ asset, image }) => {
    const tmp = document.createElement('canvas');
    renderAssetToCanvas(tmp, image, asset, globalStamp, {
      includeAnnotations: true,
      includeStamp: true
    });
    const ratio = tmp.height > maxColH ? maxColH / tmp.height : 1;
    const drawW = Math.max(220, Math.min(720, Math.round(tmp.width * ratio)));
    const drawH = Math.round((tmp.height / tmp.width) * drawW);
    return { asset, canvas: tmp, drawW, drawH };
  });

  const totalW =
    pad * 2 + rendered.reduce((sum, r) => sum + r.drawW, 0) + gap * Math.max(0, rendered.length - 1);
  const maxDrawH = Math.max(240, ...rendered.map((r) => r.drawH));
  const totalH = headerH + maxDrawH + cardLabelH + pad * 1.5;

  const sheet = document.createElement('canvas');
  sheet.width = Math.max(640, totalW);
  sheet.height = Math.round(totalH);
  const ctx = sheet.getContext('2d')!;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 26px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
  ctx.fillText(title || 'Responsive Viewport Comparison', pad, 46);

  const firstUrl = items[0]?.asset.metadata.url;
  if (firstUrl) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 14px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(truncateMiddle(firstUrl, 120), pad, 72);
  }

  let curX = pad;
  for (const r of rendered) {
    const label = `${r.asset.metadata.presetName || r.asset.name} — ${r.asset.metadata.viewportWidth}×${r.asset.metadata.viewportHeight}`;
    ctx.fillStyle = '#1e293b';
    drawRoundedRect(ctx, curX, headerH, r.drawW, cardLabelH + r.drawH + 10, 12);
    ctx.fill();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 15px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    ctx.fillText(label, curX + 14, headerH + 27);

    ctx.drawImage(r.canvas, curX, headerH + cardLabelH, r.drawW, r.drawH);
    curX += r.drawW + gap;
  }

  return sheet;
}
