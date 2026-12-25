import type { SitemapFinding, SitemapProbeResult } from '../shared/types';

declare global {
  interface Window {
    __defectStudioSitemapErrors?: SitemapFinding[];
    __defectStudioSitemapErrorHooked?: boolean;
    __defectStudioLastSitemapProbe?: SitemapProbeResult;
  }
}

function installErrorHook(): void {
  if (window.__defectStudioSitemapErrorHooked) return;
  window.__defectStudioSitemapErrorHooked = true;
  window.__defectStudioSitemapErrors = [];

  window.addEventListener('error', (e) => {
    const bucket = window.__defectStudioSitemapErrors;
    if (!bucket || bucket.length >= 10) return;
    const msg = e.message || 'Uncaught page error';
    bucket.push({ level: 'error', code: 'JS_ERROR', message: msg.slice(0, 180) });
  });

  window.addEventListener('unhandledrejection', (e) => {
    const bucket = window.__defectStudioSitemapErrors;
    if (!bucket || bucket.length >= 10) return;
    const reason = e.reason instanceof Error ? e.reason.message : String(e.reason ?? 'Unhandled rejection');
    bucket.push({ level: 'error', code: 'UNHANDLED_REJECTION', message: reason.slice(0, 180) });
  });
}

function runSitemapProbe(): SitemapProbeResult {
  installErrorHook();

  const origin = window.location.origin;
  const linksSet = new Set<string>();
  const anchors = document.querySelectorAll<HTMLAnchorElement>('a[href]');

  for (const a of anchors) {
    if (a.hasAttribute('download')) continue;
    const rawHref = a.getAttribute('href') ?? '';
    if (!rawHref || /^(mailto|tel|javascript|data|blob|#)/i.test(rawHref.trim())) continue;
    try {
      const resolved = new URL(a.href, window.location.href);
      if (resolved.origin !== origin) continue;
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
      resolved.hash = '';
      if (resolved.pathname.length > 1 && resolved.pathname.endsWith('/')) {
        resolved.pathname = resolved.pathname.slice(0, -1);
      }
      linksSet.add(resolved.toString());
    } catch {
      // ignore invalid URLs
    }
  }

  // Include any <link rel="sitemap"> references as hints
  const sitemapLinks = document.querySelectorAll<HTMLLinkElement>('link[rel~="sitemap"][href]');
  for (const ln of sitemapLinks) {
    try {
      const resolved = new URL(ln.href, window.location.href);
      if (resolved.origin === origin) {
        linksSet.add(resolved.toString());
      }
    } catch {
      // ignore
    }
  }

  const findings: SitemapFinding[] = [...(window.__defectStudioSitemapErrors ?? [])];

  const title = (document.title || '').trim();
  if (!title) {
    findings.push({
      level: 'warning',
      code: 'MISSING_TITLE',
      message: 'Page is missing a <title> element.'
    });
  } else if (/\b(404|500|502|503|not found|page not found|server error)\b/i.test(title)) {
    findings.push({
      level: 'error',
      code: 'ERROR_TITLE',
      message: `Page title indicates an error: "${title.slice(0, 80)}"`
    });
  }

  const h1 = document.querySelector('h1');
  if (!h1 || !h1.textContent?.trim()) {
    findings.push({
      level: 'info',
      code: 'MISSING_H1',
      message: 'No non-empty <h1> heading found on this page.'
    });
  }

  const bodyTextLen = (document.body?.innerText ?? '').trim().length;
  if (bodyTextLen === 0) {
    findings.push({
      level: 'warning',
      code: 'EMPTY_BODY',
      message: 'Page body appears empty after load.'
    });
  }

  let brokenImgCount = 0;
  let missingAltCount = 0;
  const imgs = document.querySelectorAll<HTMLImageElement>('img');
  for (const img of imgs) {
    if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) {
      brokenImgCount += 1;
    }
    if (!img.hasAttribute('alt')) {
      missingAltCount += 1;
    }
  }

  if (brokenImgCount > 0) {
    findings.push({
      level: 'warning',
      code: 'BROKEN_IMAGES',
      message: `${brokenImgCount} image${brokenImgCount === 1 ? '' : 's'} failed to load (naturalWidth = 0).`
    });
  }

  if (missingAltCount > 0) {
    findings.push({
      level: 'info',
      code: 'MISSING_ALT',
      message: `${missingAltCount} image${missingAltCount === 1 ? '' : 's'} missing an alt attribute.`
    });
  }

  const result: SitemapProbeResult = {
    url: window.location.href,
    title,
    links: Array.from(linksSet).slice(0, 500),
    findings
  };
  window.__defectStudioLastSitemapProbe = result;
  return result;
}

runSitemapProbe();
