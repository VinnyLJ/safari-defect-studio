import { getSessionQaGuides } from '../shared/db';
import {
  buildCaptureFilename,
  deduplicateFilename,
  sanitizeFolderName
} from '../shared/filename';
import { computeExportDimensions } from '../shared/presets';
import { createZipBlob } from '../shared/zip';
import type {
  CaptureAsset,
  CaptureSession,
  ExportSizePreset,
  ExtensionSettings,
  ZipExportLayout
} from '../shared/types';
import { renderAssetToCanvas, renderComparisonSheet } from './canvas-renderer';
import {
  generateQaDetailedMarkdown,
  generateQaHtmlReport,
  generateQaOverviewMarkdown
} from './qa-report';
import { generateReportMarkdown } from './report-formatter';

function canvasToBlobAsync(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode canvas image.'));
      },
      mimeType,
      quality
    );
  });
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to load image blob.'));
    };
    img.src = url;
  });
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 500);
}

export async function renderAssetBlob(
  asset: CaptureAsset,
  image: HTMLImageElement | ImageBitmap,
  settings: ExtensionSettings,
  preset?: ExportSizePreset
): Promise<Blob> {
  const fullCanvas = document.createElement('canvas');
  renderAssetToCanvas(fullCanvas, image, asset, settings.stamp, {
    includeAnnotations: true,
    includeStamp: true
  });

  const format = preset?.format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const quality = preset?.quality;

  if (!preset || (!preset.maxWidth && !preset.scale)) {
    return canvasToBlobAsync(fullCanvas, format, quality);
  }

  const target = computeExportDimensions(
    fullCanvas.width,
    fullCanvas.height,
    asset.metadata.dpr || 1,
    preset
  );

  if (target.width === fullCanvas.width && target.height === fullCanvas.height) {
    return canvasToBlobAsync(fullCanvas, format, quality);
  }

  const scaled = document.createElement('canvas');
  scaled.width = target.width;
  scaled.height = target.height;
  const ctx = scaled.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (format === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, scaled.width, scaled.height);
  }
  ctx.drawImage(fullCanvas, 0, 0, target.width, target.height);
  return canvasToBlobAsync(scaled, format, quality);
}

export async function copyAnnotatedPng(
  asset: CaptureAsset,
  image: HTMLImageElement | ImageBitmap,
  settings: ExtensionSettings
): Promise<void> {
  const blob = await renderAssetBlob(asset, image, settings);
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    throw new Error('Image clipboard copy is not supported in this context.');
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

export async function downloadAnnotatedPng(
  asset: CaptureAsset,
  image: HTMLImageElement | ImageBitmap,
  session: CaptureSession,
  settings: ExtensionSettings,
  preset?: ExportSizePreset,
  index?: number
): Promise<string> {
  const ext = preset?.format === 'jpeg' ? 'jpg' : 'png';
  const blob = await renderAssetBlob(asset, image, settings, preset);
  const sizeTag = preset?.maxWidth ? `${preset.maxWidth}w` : preset?.scale ? `${preset.scale}x` : undefined;
  const filename = buildCaptureFilename(asset, session, settings.filename, ext, { index, sizeTag });
  triggerDownload(blob, filename);
  return filename;
}

export async function downloadComparisonSheet(
  items: Array<{ asset: CaptureAsset; image: HTMLImageElement | ImageBitmap }>,
  session: CaptureSession,
  settings: ExtensionSettings
): Promise<string> {
  const sheet = renderComparisonSheet(items, session.report.title || session.name, settings.stamp);
  const blob = await canvasToBlobAsync(sheet, 'image/png');
  const first = items[0]?.asset;
  const filename = first
    ? buildCaptureFilename(first, session, settings.filename, 'png', { sizeTag: 'comparison' })
    : 'comparison-sheet.png';
  triggerDownload(blob, filename);
  return filename;
}

export function computeArchiveFolderPrefix(
  asset: CaptureAsset,
  session: CaptureSession,
  layout: ZipExportLayout,
  separator: '-' | '_' = '-'
): string {
  if (layout === 'flat') return '';
  if (layout === 'viewport') {
    const vpLabel =
      asset.metadata.presetName ||
      `${Math.round(asset.metadata.viewportWidth)}x${Math.round(asset.metadata.viewportHeight)}`;
    return sanitizeFolderName(vpLabel, separator);
  }
  if (!asset.folderId) return '';
  const folder = (session.folders ?? []).find((f) => f.id === asset.folderId);
  return folder ? sanitizeFolderName(folder.name, separator) : '';
}

export async function exportSessionZip(
  session: CaptureSession,
  assets: CaptureAsset[],
  getBlobFn: (blobKey: string) => Promise<Blob | undefined>,
  settings: ExtensionSettings,
  preset?: ExportSizePreset,
  layout: ZipExportLayout = 'folders'
): Promise<string> {
  const entries: Array<{ name: string; data: Uint8Array }> = [];
  const usedNames = new Set<string>();
  const assetFilenames: Record<string, string> = {};
  const assetDataUrls: Record<string, string> = {};
  const folderMap = new Map((session.folders ?? []).map((f) => [f.id, f.name]));
  const guides = await getSessionQaGuides(session.id).catch(() => []);
  const needDataUrls = guides.length > 0;

  for (let i = 0; i < assets.length; i++) {
    const asset = assets[i];
    const rawBlob = await getBlobFn(asset.blobKey);
    if (!rawBlob) continue;

    const folderName = asset.folderId ? folderMap.get(asset.folderId) : undefined;
    const prefix = computeArchiveFolderPrefix(asset, session, layout, settings.filename.separator);

    if (asset.kind === 'video') {
      const ext = asset.mimeType.includes('webm') ? 'webm' : 'mp4';
      const baseName = buildCaptureFilename(asset, session, settings.filename, ext, {
        index: i + 1,
        folderName
      });
      const candidate = prefix ? `${prefix}/${baseName}` : baseName;
      const unique = deduplicateFilename(candidate, usedNames);
      assetFilenames[asset.id] = unique;
      entries.push({ name: unique, data: new Uint8Array(await rawBlob.arrayBuffer()) });
    } else {
      const img = await loadImageFromBlob(rawBlob);
      const renderedBlob = await renderAssetBlob(asset, img, settings, preset);
      const ext = preset?.format === 'jpeg' ? 'jpg' : 'png';
      const sizeTag = preset?.maxWidth ? `${preset.maxWidth}w` : preset?.scale ? `${preset.scale}x` : undefined;
      const baseName = buildCaptureFilename(asset, session, settings.filename, ext, {
        index: i + 1,
        sizeTag,
        folderName
      });
      const candidate = prefix ? `${prefix}/${baseName}` : baseName;
      const unique = deduplicateFilename(candidate, usedNames);
      assetFilenames[asset.id] = unique;
      const bytes = new Uint8Array(await renderedBlob.arrayBuffer());
      entries.push({ name: unique, data: bytes });
      if (needDataUrls) {
        assetDataUrls[asset.id] = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.readAsDataURL(renderedBlob);
        });
      }
    }
  }

  const encoder = new TextEncoder();
  const reportMd = generateReportMarkdown(session, assets, assetFilenames);
  entries.push({ name: 'REPORT.md', data: encoder.encode(reportMd) });

  if (guides.length > 0) {
    const primary = guides[0];
    entries.push({
      name: 'qa/QA_OVERVIEW.md',
      data: encoder.encode(
        generateQaOverviewMarkdown(session, primary, assets, assetFilenames, session.report.formatTarget)
      )
    });
    entries.push({
      name: 'qa/QA_DETAILED.md',
      data: encoder.encode(
        generateQaDetailedMarkdown(session, primary, assets, assetFilenames, session.report.formatTarget)
      )
    });
    entries.push({
      name: 'qa/QA_REPORT.html',
      data: encoder.encode(
        generateQaHtmlReport(session, primary, assets, assetFilenames, assetDataUrls)
      )
    });
    entries.push({
      name: 'qa/guides.json',
      data: encoder.encode(JSON.stringify(guides, null, 2))
    });
  }

  const metaJson = JSON.stringify(
    {
      session: {
        id: session.id,
        name: session.name,
        description: session.description ?? '',
        folders: (session.folders ?? []).map((f) => ({ id: f.id, name: f.name })),
        exportLayout: layout,
        qaGuideCount: guides.length,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        report: session.report
      },
      assets: assets.map((a) => ({
        id: a.id,
        name: a.name,
        kind: a.kind,
        file: assetFilenames[a.id],
        folderId: a.folderId ?? null,
        folder: a.folderId ? folderMap.get(a.folderId) ?? null : null,
        tags: a.tags ?? [],
        width: a.width,
        height: a.height,
        durationSec: a.durationSec,
        annotations: a.annotations,
        videoNotes: a.videoNotes,
        trim: a.trim,
        metadata: a.metadata
      }))
    },
    null,
    2
  );
  entries.push({ name: 'metadata.json', data: encoder.encode(metaJson) });

  const zipBlob = createZipBlob(entries);
  const safeSession = session.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'evidence';
  const zipName = `defect-studio-${safeSession}.zip`;
  triggerDownload(zipBlob, zipName);
  return zipName;
}
