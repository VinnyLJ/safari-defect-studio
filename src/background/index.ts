import { ext } from '../shared/browser-api';
import {
  ensureFolder,
  getOrCreateActiveSession,
  saveAssetWithBlob,
  saveSitemapRun
} from '../shared/db';
import type { CommandResult, ExtensionMessage } from '../shared/messages';
import { computeAdjustedWindowSize } from '../shared/presets';
import { loadSettings } from '../shared/settings';
import {
  isSafeNavigationUrl,
  isSameOrigin,
  normalizeCrawlUrl,
  parseRobotsTxtSitemaps,
  parseSitemapXml
} from '../shared/sitemap-utils';
import {
  createId,
  type CaptureAsset,
  type CropRect,
  type PageProbeResult,
  type SitemapCrawlConfig,
  type SitemapFinding,
  type SitemapNode,
  type SitemapProbeResult,
  type SitemapRun,
  type SitemapSource
} from '../shared/types';

const MAX_STITCH_HEIGHT = 16000;

interface ScrollPrepResponse {
  totalWidth: number;
  totalHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  dpr: number;
}

const pendingRegionResolvers = new Map<
  number,
  { resolve: (val: { rect: CropRect; dpr: number; meta: PageProbeResult } | null) => void }
>();

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function isRestrictedUrl(url?: string): boolean {
  if (!url) return true;
  return /^(safari-extension|chrome-extension|moz-extension|safari|about|chrome|devtools):/i.test(
    url
  );
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

async function blobToImageBitmap(blob: Blob): Promise<ImageBitmap> {
  return createImageBitmap(blob);
}

async function canvasToBlob(canvas: OffscreenCanvas): Promise<Blob> {
  return canvas.convertToBlob({ type: 'image/png' });
}

async function probeTab(tabId: number): Promise<PageProbeResult> {
  const results = await ext.scripting.executeScript<PageProbeResult>({
    target: { tabId },
    files: ['content/meta-probe.js']
  });
  let val = results?.[0]?.result;
  if (!val || typeof val.innerWidth !== 'number') {
    const readback = await ext.scripting
      .executeScript<PageProbeResult | undefined>({
        target: { tabId },
        func: () => (window as unknown as { __defectStudioLastProbe?: PageProbeResult }).__defectStudioLastProbe
      })
      .catch(() => []);
    val = readback?.[0]?.result;
  }
  if (val && typeof val.innerWidth === 'number') {
    return val;
  }
  const tab = await ext.tabs.get(tabId);
  return {
    url: tab.url ?? '',
    title: tab.title ?? '',
    innerWidth: tab.width ?? 1280,
    innerHeight: tab.height ?? 800,
    outerWidth: tab.width ?? 1280,
    outerHeight: tab.height ?? 800,
    devicePixelRatio: 2,
    availWidth: 1920,
    availHeight: 1080,
    userAgent: navigator.userAgent
  };
}

function broadcastProgress(current: number, total: number, label: string): void {
  void ext.runtime
    .sendMessage({ type: 'CAPTURE_PROGRESS', current, total, label } satisfies ExtensionMessage)
    .catch(() => {});
}

function notifySessionUpdated(sessionId: string, assetId?: string): void {
  void ext.runtime
    .sendMessage({ type: 'SESSION_UPDATED', sessionId, assetId } satisfies ExtensionMessage)
    .catch(() => {});
}

async function getActiveTab(preferredTabId?: number): Promise<chrome.tabs.Tab> {
  if (typeof preferredTabId === 'number') {
    return ext.tabs.get(preferredTabId);
  }
  const tabs = await ext.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (!tab?.id) {
    throw new Error('No active tab found.');
  }
  return tab;
}

async function openOrFocusStudio(opts: {
  sessionId?: string;
  view?: 'annotator' | 'recorder';
  tabId?: number;
  presetId?: string;
  openSettings?: boolean;
}): Promise<void> {
  const params = new URLSearchParams();
  if (opts.sessionId) params.set('session', opts.sessionId);
  if (opts.view) params.set('view', opts.view);
  if (typeof opts.tabId === 'number') params.set('tabId', String(opts.tabId));
  if (opts.presetId) params.set('preset', opts.presetId);
  if (opts.openSettings) params.set('settings', '1');

  const query = params.toString();
  const baseUrl = ext.runtime.getURL('studio.html');
  const fullUrl = query ? `${baseUrl}?${query}` : baseUrl;

  const existing = await ext.tabs.query({ url: `${baseUrl}*` });
  if (existing.length > 0 && existing[0].id !== undefined) {
    const tab = existing[0];
    await ext.tabs.update(tab.id!, { active: true, url: fullUrl });
    if (typeof tab.windowId === 'number') {
      await ext.windows.update(tab.windowId, { focused: true });
    }
    return;
  }
  await ext.tabs.create({ url: fullUrl, active: true });
}

function buildAsset(params: {
  sessionId: string;
  name: string;
  width: number;
  height: number;
  meta: PageProbeResult;
  mode: CaptureAsset['metadata']['mode'];
  presetName?: string;
  clampedByScreen?: boolean;
  folderId?: string | null;
  tags?: string[];
}): CaptureAsset {
  const id = createId('asset');
  return {
    id,
    sessionId: params.sessionId,
    kind: 'image',
    name: params.name,
    mimeType: 'image/png',
    width: Math.round(params.width),
    height: Math.round(params.height),
    blobKey: `blob_${id}`,
    annotations: [],
    folderId: params.folderId ?? null,
    tags: params.tags ?? [],
    metadata: {
      url: params.meta.url,
      title: params.meta.title,
      capturedAt: new Date().toISOString(),
      viewportWidth: Math.round(params.meta.innerWidth),
      viewportHeight: Math.round(params.meta.innerHeight),
      dpr: params.meta.devicePixelRatio || 1,
      userAgent: params.meta.userAgent,
      mode: params.mode,
      presetName: params.presetName,
      clampedByScreen: params.clampedByScreen
    },
    createdAt: Date.now()
  };
}

async function captureVisibleTabAsAsset(
  tab: chrome.tabs.Tab,
  sessionId: string,
  opts: {
    mode?: CaptureAsset['metadata']['mode'];
    name?: string;
    presetName?: string;
    clampedByScreen?: boolean;
    openStudio?: boolean;
    folderId?: string | null;
    tags?: string[];
  } = {}
): Promise<CaptureAsset> {
  if (!tab.id || isRestrictedUrl(tab.url)) {
    throw new Error('Cannot capture restricted Safari system or extension pages.');
  }

  const meta = await probeTab(tab.id);
  const dataUrl = await ext.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  const blob = await dataUrlToBlob(dataUrl);
  const bitmap = await blobToImageBitmap(blob);
  const width = bitmap.width;
  const height = bitmap.height;
  bitmap.close();

  const label =
    opts.name ||
    (opts.presetName
      ? `${opts.presetName} (${meta.innerWidth}×${meta.innerHeight})`
      : `Visible (${meta.innerWidth}×${meta.innerHeight})`);

  const asset = buildAsset({
    sessionId,
    name: label,
    width,
    height,
    meta,
    mode: opts.mode ?? 'visible',
    presetName: opts.presetName,
    clampedByScreen: opts.clampedByScreen,
    folderId: opts.folderId,
    tags: opts.tags
  });

  await saveAssetWithBlob(asset, blob);
  notifySessionUpdated(sessionId, asset.id);

  if (opts.openStudio !== false) {
    await openOrFocusStudio({ sessionId, view: 'annotator' });
  }
  return asset;
}

async function cropDataUrl(dataUrl: string, rect: CropRect, fallbackDpr: number): Promise<{ blob: Blob; width: number; height: number }> {
  const rawBlob = await dataUrlToBlob(dataUrl);
  const bitmap = await blobToImageBitmap(rawBlob);
  // Derive true ratio from actual captured image vs window innerWidth when possible.
  const scale = fallbackDpr > 0 ? fallbackDpr : 1;
  const sx = Math.max(0, Math.min(bitmap.width - 1, Math.round(rect.x * scale)));
  const sy = Math.max(0, Math.min(bitmap.height - 1, Math.round(rect.y * scale)));
  const sw = Math.max(1, Math.min(bitmap.width - sx, Math.round(rect.width * scale)));
  const sh = Math.max(1, Math.min(bitmap.height - sy, Math.round(rect.height * scale)));

  const canvas = new OffscreenCanvas(sw, sh);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('OffscreenCanvas 2D context unavailable.');
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
  bitmap.close();

  return { blob: await canvasToBlob(canvas), width: sw, height: sh };
}

async function captureFullPageAsAsset(
  tab: chrome.tabs.Tab,
  sessionId: string,
  opts: {
    mode?: CaptureAsset['metadata']['mode'];
    name?: string;
    presetName?: string;
    clampedByScreen?: boolean;
    openStudio?: boolean;
    folderId?: string | null;
    tags?: string[];
  } = {}
): Promise<CaptureAsset> {
  if (!tab.id || isRestrictedUrl(tab.url)) {
    throw new Error('Cannot capture restricted Safari system or extension pages.');
  }

  const tabId = tab.id;
  await ext.scripting.executeScript({ target: { tabId }, files: ['content/scroll-capture.js'] });
  const prep = (await ext.tabs.sendMessage<ScrollPrepResponse>(tabId, {
    type: 'SCROLL_PREPARE'
  })) as ScrollPrepResponse;

  const meta = await probeTab(tabId);
  const maxHeightCss = Math.floor(MAX_STITCH_HEIGHT / Math.max(1, prep.dpr));
  const targetTotalH = Math.min(prep.totalHeight, maxHeightCss);
  const stepH = Math.max(100, prep.viewportHeight);
  const steps: number[] = [];

  for (let y = 0; y < targetTotalH; y += stepH) {
    steps.push(y);
    if (y + stepH >= targetTotalH) break;
  }

  const slices: Array<{ bitmap: ImageBitmap; actualY: number }> = [];
  let imgWidth = 0;
  let imgScale = prep.dpr || 1;

  try {
    for (let i = 0; i < steps.length; i++) {
      broadcastProgress(i + 1, steps.length, `Scrolling section ${i + 1}/${steps.length}`);
      const res = (await ext.tabs.sendMessage<{ scrollY: number }>(tabId, {
        type: 'SCROLL_STEP',
        y: steps[i],
        hideFixed: i > 0
      })) as { scrollY: number };

      const dataUrl = await ext.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      const blob = await dataUrlToBlob(dataUrl);
      const bitmap = await blobToImageBitmap(blob);
      if (i === 0) {
        imgWidth = bitmap.width;
        imgScale = prep.viewportWidth > 0 ? bitmap.width / prep.viewportWidth : prep.dpr || 1;
      }
      slices.push({ bitmap, actualY: res?.scrollY ?? steps[i] });
    }
  } finally {
    await ext.tabs.sendMessage(tabId, { type: 'SCROLL_RESTORE' }).catch(() => {});
  }

  const finalHeightPx = Math.min(
    MAX_STITCH_HEIGHT,
    Math.max(
      slices[0]?.bitmap.height ?? 1,
      Math.round(targetTotalH * imgScale)
    )
  );
  const canvas = new OffscreenCanvas(Math.max(1, imgWidth), Math.max(1, finalHeightPx));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('OffscreenCanvas 2D context unavailable.');

  for (const slice of slices) {
    const destY = Math.round(slice.actualY * imgScale);
    ctx.drawImage(slice.bitmap, 0, destY);
    slice.bitmap.close();
  }

  const stitchedBlob = await canvasToBlob(canvas);
  const label =
    opts.name ||
    (opts.presetName
      ? `${opts.presetName} Full (${meta.innerWidth}×${meta.innerHeight})`
      : `Full Page (${meta.innerWidth}×${targetTotalH})`);

  const asset = buildAsset({
    sessionId,
    name: label,
    width: canvas.width,
    height: canvas.height,
    meta: { ...meta, innerHeight: meta.innerHeight },
    mode: opts.mode ?? 'fullpage',
    presetName: opts.presetName,
    clampedByScreen: opts.clampedByScreen,
    folderId: opts.folderId,
    tags: opts.tags
  });

  await saveAssetWithBlob(asset, stitchedBlob);
  notifySessionUpdated(sessionId, asset.id);

  if (opts.openStudio !== false) {
    await openOrFocusStudio({ sessionId, view: 'annotator' });
  }
  return asset;
}

async function captureRegionFlow(tab: chrome.tabs.Tab, sessionId: string): Promise<CaptureAsset | null> {
  if (!tab.id || isRestrictedUrl(tab.url)) {
    throw new Error('Cannot capture restricted Safari system or extension pages.');
  }

  const tabId = tab.id;
  // Cancel any stale picker awaiting this tab.
  const prev = pendingRegionResolvers.get(tabId);
  if (prev) {
    prev.resolve(null);
    pendingRegionResolvers.delete(tabId);
  }

  const pickedPromise = new Promise<{ rect: CropRect; dpr: number; meta: PageProbeResult } | null>(
    (resolve) => {
      pendingRegionResolvers.set(tabId, { resolve });
    }
  );

  await ext.scripting.executeScript({ target: { tabId }, files: ['content/region-picker.js'] });
  const picked = await pickedPromise;
  if (!picked) return null;

  const dataUrl = await ext.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  const actualScale =
    picked.meta.innerWidth > 0
      ? (await (async () => {
          const tmp = await blobToImageBitmap(await dataUrlToBlob(dataUrl));
          const ratio = tmp.width / picked.meta.innerWidth;
          tmp.close();
          return ratio;
        })())
      : picked.dpr;

  const { blob, width, height } = await cropDataUrl(dataUrl, picked.rect, actualScale);

  const asset = buildAsset({
    sessionId,
    name: `Region (${Math.round(picked.rect.width)}×${Math.round(picked.rect.height)})`,
    width,
    height,
    meta: picked.meta,
    mode: 'region'
  });

  await saveAssetWithBlob(asset, blob);
  notifySessionUpdated(sessionId, asset.id);
  await openOrFocusStudio({ sessionId, view: 'annotator' });
  return asset;
}

async function waitForTabLoad(tabId: number, timeoutMs = 15000): Promise<void> {
  const existing = await ext.tabs.get(tabId);
  if (existing.status === 'complete') return;

  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      ext.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    }, timeoutMs);

    const onUpdated = (updatedId: number, info: chrome.tabs.TabChangeInfo) => {
      if (updatedId === tabId && info.status === 'complete') {
        clearTimeout(timer);
        ext.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
    };
    ext.tabs.onUpdated.addListener(onUpdated);
  });
}

async function captureMatrixFlow(
  sourceTab: chrome.tabs.Tab,
  presetIds: string[],
  mode: 'visible' | 'fullpage',
  sessionId: string
): Promise<CaptureAsset[]> {
  if (!sourceTab.url || isRestrictedUrl(sourceTab.url)) {
    throw new Error('Cannot run viewport matrix on restricted pages.');
  }

  const settings = await loadSettings();
  const presets = settings.viewportPresets.filter((p) => presetIds.includes(p.id));
  if (presets.length === 0) {
    throw new Error('Select at least one viewport size.');
  }

  const first = presets[0];
  const createdWin = await ext.windows.create({
    url: sourceTab.url,
    type: 'popup',
    width: Math.max(320, first.width),
    height: Math.max(400, first.height),
    focused: true
  });

  const winId = createdWin.id;
  const captureTabId = createdWin.tabs?.[0]?.id;
  if (typeof winId !== 'number' || typeof captureTabId !== 'number') {
    throw new Error('Safari could not create the temporary viewport capture window.');
  }

  const saved: CaptureAsset[] = [];

  try {
    await waitForTabLoad(captureTabId);
    await sleep(300);

    for (let i = 0; i < presets.length; i++) {
      const preset = presets[i];
      broadcastProgress(i + 1, presets.length, `Capturing ${preset.name} (${preset.width}×${preset.height})`);

      const beforeMeta = await probeTab(captureTabId);
      const adj = computeAdjustedWindowSize(
        preset.width,
        preset.height,
        beforeMeta.outerWidth,
        beforeMeta.outerHeight,
        beforeMeta.innerWidth,
        beforeMeta.innerHeight,
        beforeMeta.availWidth,
        beforeMeta.availHeight
      );

      await ext.windows.update(winId, { width: adj.width, height: adj.height });
      await sleep(settings.matrixSettleMs);

      const capTab = await ext.tabs.get(captureTabId);
      const asset =
        mode === 'fullpage'
          ? await captureFullPageAsAsset(capTab, sessionId, {
              mode: 'matrix',
              presetName: preset.name,
              clampedByScreen: adj.clampedByScreen,
              openStudio: false
            })
          : await captureVisibleTabAsAsset(capTab, sessionId, {
              mode: 'matrix',
              presetName: preset.name,
              clampedByScreen: adj.clampedByScreen,
              openStudio: false
            });
      saved.push(asset);
    }
  } finally {
    await ext.windows.remove(winId).catch(() => {});
  }

  broadcastProgress(presets.length, presets.length, 'Matrix capture complete');
  await openOrFocusStudio({ sessionId, view: 'annotator' });
  return saved;
}

async function captureDelayedFlow(
  tab: chrome.tabs.Tab,
  delaySec: number,
  sessionId: string
): Promise<CaptureAsset> {
  const safeSec = Math.max(1, Math.min(10, Math.round(delaySec)));
  await ext.action.setBadgeBackgroundColor({ color: '#f43f5e' });
  try {
    for (let remaining = safeSec; remaining > 0; remaining--) {
      await ext.action.setBadgeText({ text: String(remaining) });
      await sleep(1000);
    }
    await ext.action.setBadgeText({ text: '' });
    return await captureVisibleTabAsAsset(tab, sessionId, {
      mode: 'visible',
      name: `Delayed (${safeSec}s)`
    });
  } finally {
    await ext.action.setBadgeText({ text: '' }).catch(() => {});
  }
}

async function resizeWindowForRecording(tabId: number, width: number, height: number): Promise<void> {
  const tab = await ext.tabs.get(tabId);
  if (typeof tab.windowId !== 'number') return;
  const meta = await probeTab(tabId);
  const adj = computeAdjustedWindowSize(
    width,
    height,
    meta.outerWidth,
    meta.outerHeight,
    meta.innerWidth,
    meta.innerHeight,
    meta.availWidth,
    meta.availHeight
  );
  await ext.windows.update(tab.windowId, { width: adj.width, height: adj.height });
}

// ============================================================
// Safe Read-Only Sitemap Discovery & Autonomous QA Crawl Engine
// ============================================================

const activeCrawlControl = {
  running: false,
  paused: false,
  cancelled: false,
  runId: ''
};

function broadcastSitemapProgress(run: SitemapRun, visited: number, total: number, currentUrl: string): void {
  void ext.runtime
    .sendMessage({
      type: 'SITEMAP_PROGRESS',
      run,
      visited,
      total,
      currentUrl
    } satisfies ExtensionMessage)
    .catch(() => {});
}

async function fetchTextSafe(url: string, timeoutMs = 6000): Promise<{ status: number; text: string } | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'GET', credentials: 'omit', signal: ctrl.signal });
    const text = await res.text();
    return { status: res.status, text };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function discoverSitemapSeedUrls(
  rootOrigin: string,
  excludePatterns: string[]
): Promise<Array<{ url: string; source: SitemapSource }>> {
  const discovered: Array<{ url: string; source: SitemapSource }> = [];
  const seen = new Set<string>();
  const sitemapQueue: Array<{ url: string; source: SitemapSource }> = [];

  const robots = await fetchTextSafe(`${rootOrigin}/robots.txt`);
  if (robots && robots.status >= 200 && robots.status < 300) {
    for (const smUrl of parseRobotsTxtSitemaps(robots.text)) {
      if (isSameOrigin(smUrl, rootOrigin)) {
        sitemapQueue.push({ url: smUrl, source: 'robots-txt' });
      }
    }
  }

  sitemapQueue.push({ url: `${rootOrigin}/sitemap.xml`, source: 'sitemap-xml' });
  sitemapQueue.push({ url: `${rootOrigin}/sitemap_index.xml`, source: 'sitemap-xml' });

  const visitedSitemaps = new Set<string>();
  while (sitemapQueue.length > 0 && visitedSitemaps.size < 8 && discovered.length < 200) {
    const item = sitemapQueue.shift()!;
    if (visitedSitemaps.has(item.url)) continue;
    visitedSitemaps.add(item.url);

    const xmlRes = await fetchTextSafe(item.url);
    if (!xmlRes || xmlRes.status < 200 || xmlRes.status >= 300) continue;
    if (!xmlRes.text.includes('<url') && !xmlRes.text.includes('<sitemap')) continue;

    const parsed = parseSitemapXml(xmlRes.text, rootOrigin);
    for (const nested of parsed.nestedSitemaps) {
      if (!visitedSitemaps.has(nested)) {
        sitemapQueue.push({ url: nested, source: 'sitemap-xml' });
      }
    }
    for (const pageUrl of parsed.urls) {
      if (!seen.has(pageUrl) && isSafeNavigationUrl(pageUrl, excludePatterns)) {
        seen.add(pageUrl);
        discovered.push({ url: pageUrl, source: item.source });
      }
    }
  }

  return discovered;
}

async function probeSitemapTab(tabId: number): Promise<SitemapProbeResult> {
  const results = await ext.scripting.executeScript<SitemapProbeResult>({
    target: { tabId },
    files: ['content/sitemap-probe.js']
  });
  let val = results?.[0]?.result;
  if (!val || !Array.isArray(val.links)) {
    const readback = await ext.scripting
      .executeScript<SitemapProbeResult | undefined>({
        target: { tabId },
        func: () =>
          (window as unknown as { __defectStudioLastSitemapProbe?: SitemapProbeResult })
            .__defectStudioLastSitemapProbe
      })
      .catch(() => []);
    val = readback?.[0]?.result;
  }
  if (val && Array.isArray(val.links)) return val;
  const tab = await ext.tabs.get(tabId);
  return {
    url: tab.url ?? '',
    title: tab.title ?? '',
    links: [],
    findings: [
      {
        level: 'warning',
        code: 'PROBE_UNAVAILABLE',
        message: 'Could not inspect DOM links or health checks on this page.'
      }
    ]
  };
}

async function runSitemapCrawl(sessionId: string, config: SitemapCrawlConfig): Promise<SitemapRun> {
  if (activeCrawlControl.running) {
    throw new Error('A sitemap crawl is already running. Cancel it first.');
  }

  const normalizedSeed = normalizeCrawlUrl(config.seedUrl);
  if (!normalizedSeed) {
    throw new Error('Enter a valid http:// or https:// starting URL.');
  }

  const rootOrigin = new URL(normalizedSeed).origin;
  const maxPages = Math.max(1, Math.min(200, Math.round(config.maxPages || 25)));
  const maxDepth = Math.max(0, Math.min(8, Math.round(config.maxDepth ?? 3)));
  const settleMs = Math.max(150, Math.min(3000, Math.round(config.settleMs || 450)));

  const settings = await loadSettings();
  const selectedPresets = config.captureScreenshots
    ? settings.viewportPresets.filter((p) => config.presetIds.includes(p.id))
    : [];

  let sitemapFolderId: string | null = null;
  if (config.captureScreenshots && selectedPresets.length > 0) {
    const folder = await ensureFolder(sessionId, 'Sitemap QA');
    sitemapFolderId = folder.id;
  }

  const run: SitemapRun = {
    id: createId('sm'),
    sessionId,
    rootOrigin,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    status: 'running',
    config: { ...config, seedUrl: normalizedSeed, maxPages, maxDepth, settleMs },
    nodes: []
  };

  activeCrawlControl.running = true;
  activeCrawlControl.paused = false;
  activeCrawlControl.cancelled = false;
  activeCrawlControl.runId = run.id;

  const nodeMap = new Map<string, SitemapNode>();
  const queue: SitemapNode[] = [];

  const enqueue = (
    rawUrl: string,
    depth: number,
    source: SitemapSource,
    parentUrl?: string
  ): SitemapNode | null => {
    const norm = normalizeCrawlUrl(rawUrl, parentUrl);
    if (!norm || !isSameOrigin(norm, rootOrigin)) return null;
    if (nodeMap.has(norm)) return null;
    if (nodeMap.size >= maxPages * 3) return null;

    if (!isSafeNavigationUrl(norm, config.excludePatterns)) {
      const skipped: SitemapNode = {
        id: createId('snode'),
        url: norm,
        normalizedUrl: norm,
        parentUrl,
        depth,
        source,
        status: 'skipped',
        findings: [
          {
            level: 'info',
            code: 'SKIPPED_SAFETY',
            message: 'Skipped by safe-navigation or exclude filter.'
          }
        ],
        assetIds: []
      };
      nodeMap.set(norm, skipped);
      run.nodes.push(skipped);
      return null;
    }

    const node: SitemapNode = {
      id: createId('snode'),
      url: norm,
      normalizedUrl: norm,
      parentUrl,
      depth,
      source,
      status: 'pending',
      findings: [],
      assetIds: []
    };
    nodeMap.set(norm, node);
    run.nodes.push(node);
    queue.push(node);
    return node;
  };

  enqueue(normalizedSeed, 0, 'seed');

  if (config.useSitemapXml) {
    const xmlUrls = await discoverSitemapSeedUrls(rootOrigin, config.excludePatterns);
    for (const entry of xmlUrls) {
      enqueue(entry.url, 1, entry.source, normalizedSeed);
    }
  }

  await saveSitemapRun(run);
  broadcastSitemapProgress(run, 0, Math.min(maxPages, queue.length), normalizedSeed);

  const firstW = selectedPresets[0]?.width ?? 1280;
  const firstH = selectedPresets[0]?.height ?? 800;
  let winId: number | undefined;
  let crawlTabId: number | undefined;
  let visitedCount = 0;

  try {
    const createdWin = await ext.windows.create({
      url: normalizedSeed,
      type: 'popup',
      width: Math.max(360, firstW),
      height: Math.max(480, firstH),
      focused: false
    });
    winId = createdWin.id;
    crawlTabId = createdWin.tabs?.[0]?.id;
    if (typeof winId !== 'number' || typeof crawlTabId !== 'number') {
      throw new Error('Safari could not create the temporary sitemap crawl window.');
    }

    while (queue.length > 0 && visitedCount < maxPages) {
      if (activeCrawlControl.cancelled) {
        run.status = 'cancelled';
        break;
      }
      while (activeCrawlControl.paused && !activeCrawlControl.cancelled) {
        if (run.status !== 'paused') {
          run.status = 'paused';
          await saveSitemapRun(run);
          broadcastSitemapProgress(run, visitedCount, Math.min(maxPages, visitedCount + queue.length), '');
        }
        await sleep(250);
      }
      if (activeCrawlControl.cancelled) {
        run.status = 'cancelled';
        break;
      }
      if (run.status === 'paused') {
        run.status = 'running';
      }

      const node = queue.shift()!;
      node.status = 'visiting';
      broadcastSitemapProgress(run, visitedCount, Math.min(maxPages, visitedCount + queue.length + 1), node.url);

      try {
        // Preflight HTTP status safely without submitting data
        try {
          const headRes = await fetch(node.url, { method: 'HEAD', credentials: 'omit' });
          node.httpStatus = headRes.status;
          if (headRes.status >= 400) {
            node.findings.push({
              level: 'error',
              code: `HTTP_${headRes.status}`,
              message: `Server returned HTTP ${headRes.status}.`
            });
          }
        } catch {
          // Cross-origin or HEAD blocked — continue with tab navigation
        }

        await ext.tabs.update(crawlTabId, { url: node.url });
        await waitForTabLoad(crawlTabId, 15000);
        await sleep(settleMs);

        const capTab = await ext.tabs.get(crawlTabId);
        const landedUrl = capTab.url ? normalizeCrawlUrl(capTab.url) : null;
        if (landedUrl && landedUrl !== node.normalizedUrl) {
          node.redirectedTo = landedUrl;
          node.findings.push({
            level: 'info',
            code: 'REDIRECT',
            message: `Redirected to ${landedUrl}`
          });
        }

        const probe = await probeSitemapTab(crawlTabId);
        node.title = probe.title || capTab.title || '';
        const combinedFindings: SitemapFinding[] = [...node.findings, ...probe.findings];
        node.findings = combinedFindings;

        if (config.crawlLinks && node.depth < maxDepth) {
          for (const link of probe.links) {
            if (link.endsWith('.xml')) {
              const smRes = await fetchTextSafe(link);
              if (smRes && smRes.status >= 200 && smRes.status < 300) {
                const parsed = parseSitemapXml(smRes.text, rootOrigin);
                for (const u of parsed.urls) {
                  enqueue(u, node.depth + 1, 'sitemap-xml', node.url);
                }
              }
              continue;
            }
            enqueue(link, node.depth + 1, 'link', node.url);
          }
        }

        if (config.captureScreenshots && selectedPresets.length > 0 && capTab.url && !isRestrictedUrl(capTab.url)) {
          for (const preset of selectedPresets) {
            if (activeCrawlControl.cancelled) break;
            const beforeMeta = await probeTab(crawlTabId);
            const adj = computeAdjustedWindowSize(
              preset.width,
              preset.height,
              beforeMeta.outerWidth,
              beforeMeta.outerHeight,
              beforeMeta.innerWidth,
              beforeMeta.innerHeight,
              beforeMeta.availWidth,
              beforeMeta.availHeight
            );
            await ext.windows.update(winId, { width: adj.width, height: adj.height });
            await sleep(Math.min(1200, settleMs));

            const freshTab = await ext.tabs.get(crawlTabId);
            const pathLabel = (() => {
              try {
                const p = new URL(node.url).pathname;
                return p === '/' ? 'home' : p.slice(1);
              } catch {
                return 'page';
              }
            })();

            const asset =
              config.captureMode === 'fullpage'
                ? await captureFullPageAsAsset(freshTab, sessionId, {
                    mode: 'matrix',
                    name: `${pathLabel} — ${preset.name}`,
                    presetName: preset.name,
                    clampedByScreen: adj.clampedByScreen,
                    openStudio: false,
                    folderId: sitemapFolderId,
                    tags: ['sitemap', preset.category]
                  })
                : await captureVisibleTabAsAsset(freshTab, sessionId, {
                    mode: 'matrix',
                    name: `${pathLabel} — ${preset.name}`,
                    presetName: preset.name,
                    clampedByScreen: adj.clampedByScreen,
                    openStudio: false,
                    folderId: sitemapFolderId,
                    tags: ['sitemap', preset.category]
                  });
            node.assetIds.push(asset.id);
            if (adj.clampedByScreen) {
              node.findings.push({
                level: 'info',
                code: 'VIEWPORT_CLAMPED',
                message: `${preset.name} (${preset.width}×${preset.height}) was clamped to screen bounds.`
              });
            }
          }
        }

        const hasError = node.findings.some((f) => f.level === 'error');
        const hasWarning = node.findings.some((f) => f.level === 'warning');
        node.status = hasError ? 'error' : hasWarning ? 'warning' : 'ok';
        node.visitedAt = Date.now();
      } catch (err) {
        node.status = 'error';
        node.visitedAt = Date.now();
        node.findings.push({
          level: 'error',
          code: 'NAV_ERROR',
          message: err instanceof Error ? err.message : String(err)
        });
      }

      visitedCount += 1;
      await saveSitemapRun(run);
      broadcastSitemapProgress(run, visitedCount, Math.min(maxPages, visitedCount + queue.length), node.url);
    }

    if (run.status === 'running' || run.status === 'paused') {
      run.status = activeCrawlControl.cancelled ? 'cancelled' : 'completed';
    }
  } catch (err) {
    run.status = 'error';
    run.errorMessage = err instanceof Error ? err.message : String(err);
  } finally {
    if (typeof winId === 'number') {
      await ext.windows.remove(winId).catch(() => {});
    }
    activeCrawlControl.running = false;
    activeCrawlControl.paused = false;
    activeCrawlControl.cancelled = false;
    activeCrawlControl.runId = '';
    await saveSitemapRun(run);
    broadcastSitemapProgress(run, visitedCount, Math.min(maxPages, run.nodes.length), '');
  }

  return run;
}

ext.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
  const msg = rawMessage as ExtensionMessage;
  if (!msg?.type) return;

  if (msg.type === 'REGION_PICKED' && typeof sender.tab?.id === 'number') {
    const entry = pendingRegionResolvers.get(sender.tab.id);
    if (entry) {
      pendingRegionResolvers.delete(sender.tab.id);
      entry.resolve({ rect: msg.rect, dpr: msg.dpr, meta: msg.meta });
    }
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === 'REGION_CANCELLED' && typeof sender.tab?.id === 'number') {
    const entry = pendingRegionResolvers.get(sender.tab.id);
    if (entry) {
      pendingRegionResolvers.delete(sender.tab.id);
      entry.resolve(null);
    }
    sendResponse({ ok: true });
    return true;
  }

  const handle = async (): Promise<CommandResult> => {
    switch (msg.type) {
      case 'CAPTURE_VISIBLE': {
        const session = await getOrCreateActiveSession(msg.sessionId);
        const tab = await getActiveTab(msg.tabId);
        const asset = await captureVisibleTabAsAsset(tab, session.id);
        return { ok: true, data: { sessionId: session.id, assetId: asset.id } };
      }
      case 'CAPTURE_DELAYED': {
        const session = await getOrCreateActiveSession(msg.sessionId);
        const tab = await getActiveTab(msg.tabId);
        const asset = await captureDelayedFlow(tab, msg.delaySec, session.id);
        return { ok: true, data: { sessionId: session.id, assetId: asset.id } };
      }
      case 'CAPTURE_FULL_PAGE': {
        const session = await getOrCreateActiveSession(msg.sessionId);
        const tab = await getActiveTab(msg.tabId);
        const asset = await captureFullPageAsAsset(tab, session.id);
        return { ok: true, data: { sessionId: session.id, assetId: asset.id } };
      }
      case 'CAPTURE_REGION': {
        const session = await getOrCreateActiveSession(msg.sessionId);
        const tab = await getActiveTab(msg.tabId);
        const asset = await captureRegionFlow(tab, session.id);
        return { ok: true, data: { sessionId: session.id, assetId: asset?.id } };
      }
      case 'CAPTURE_MATRIX': {
        const session = await getOrCreateActiveSession(msg.sessionId);
        const tab = await getActiveTab(msg.tabId);
        const assets = await captureMatrixFlow(tab, msg.presetIds, msg.mode, session.id);
        return { ok: true, data: { sessionId: session.id, count: assets.length } };
      }
      case 'OPEN_STUDIO': {
        const session = await getOrCreateActiveSession(msg.sessionId);
        await openOrFocusStudio({
          sessionId: session.id,
          view: msg.view,
          tabId: msg.tabId,
          presetId: msg.presetId,
          openSettings: msg.openSettings
        });
        return { ok: true };
      }
      case 'RESIZE_WINDOW_FOR_RECORDING': {
        await resizeWindowForRecording(msg.tabId, msg.width, msg.height);
        return { ok: true };
      }
      case 'LIVE_ANNOTATOR_START': {
        await ext.scripting.executeScript({
          target: { tabId: msg.tabId },
          files: ['content/live-annotator.js']
        });
        return { ok: true };
      }
      case 'LIVE_ANNOTATOR_STOP': {
        await ext.tabs.sendMessage(msg.tabId, { type: 'LIVE_ANNOTATOR_STOP' }).catch(() => {});
        return { ok: true };
      }
      case 'SITEMAP_START_CRAWL': {
        const session = await getOrCreateActiveSession(msg.sessionId);
        void runSitemapCrawl(session.id, msg.config).catch((err) => {
          console.error('Sitemap crawl error:', err);
        });
        return { ok: true };
      }
      case 'SITEMAP_PAUSE_CRAWL': {
        activeCrawlControl.paused = true;
        return { ok: true };
      }
      case 'SITEMAP_RESUME_CRAWL': {
        activeCrawlControl.paused = false;
        return { ok: true };
      }
      case 'SITEMAP_CANCEL_CRAWL': {
        activeCrawlControl.cancelled = true;
        activeCrawlControl.paused = false;
        return { ok: true };
      }
      default:
        return { ok: false, error: 'Unsupported message' };
    }
  };

  void handle()
    .then(sendResponse)
    .catch((err: unknown) => {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      } satisfies CommandResult);
    });
  return true;
});

ext.commands.onCommand.addListener((command, tab) => {
  void (async () => {
    try {
      const session = await getOrCreateActiveSession();
      if (command === 'capture-visible') {
        const target = tab?.id ? tab : await getActiveTab();
        await captureVisibleTabAsAsset(target, session.id);
      } else if (command === 'capture-region') {
        const target = tab?.id ? tab : await getActiveTab();
        await captureRegionFlow(target, session.id);
      } else if (command === 'open-studio') {
        await openOrFocusStudio({ sessionId: session.id });
      }
    } catch (err) {
      console.error('Defect Studio command error:', err);
    }
  })();
});
