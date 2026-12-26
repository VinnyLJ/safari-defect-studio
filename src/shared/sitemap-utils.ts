import type { SitemapNode, SitemapNodeStatus } from './types';

const BLOCKED_EXTENSIONS = new Set([
  '.pdf', '.zip', '.tar', '.gz', '.rar', '.7z', '.dmg', '.pkg', '.exe',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico', '.bmp',
  '.mp4', '.mov', '.webm', '.avi', '.mp3', '.wav', '.ogg',
  '.css', '.js', '.mjs', '.json', '.xml', '.rss', '.atom', '.woff', '.woff2', '.ttf', '.eot'
]);

const DESTRUCTIVE_PATH_TOKENS = [
  'logout',
  'log-out',
  'log_out',
  'signout',
  'sign-out',
  'sign_out',
  'delete',
  'remove',
  'destroy',
  'unsubscribe',
  'deactivate',
  'cancel-order',
  'checkout',
  'purchase',
  'pay-now'
];

export function normalizeCrawlUrl(rawUrl: string, baseUrl?: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^(mailto|tel|javascript|data|blob|about|safari|chrome):/i.test(trimmed)) {
    return null;
  }
  try {
    const parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    parsed.hash = '';
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isSameOrigin(url: string, rootOrigin: string): boolean {
  try {
    return new URL(url).origin === rootOrigin;
  } catch {
    return false;
  }
}

export function isSafeNavigationUrl(url: string, excludePatterns: string[] = []): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;

  const lowerPath = parsed.pathname.toLowerCase();
  const dotIdx = lowerPath.lastIndexOf('.');
  if (dotIdx !== -1) {
    const ext = lowerPath.slice(dotIdx);
    if (BLOCKED_EXTENSIONS.has(ext)) return false;
  }

  const lowerFull = `${lowerPath}${parsed.search}`.toLowerCase();
  for (const token of DESTRUCTIVE_PATH_TOKENS) {
    if (lowerFull.includes(token)) return false;
  }

  for (const rawPattern of excludePatterns) {
    const pat = rawPattern.trim().toLowerCase();
    if (!pat) continue;
    if (lowerFull.includes(pat) || parsed.href.toLowerCase().includes(pat)) {
      return false;
    }
  }

  return true;
}

const XML_ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'"
};

function unescapeXmlEntities(str: string): string {
  return str.replace(/&(amp|lt|gt|quot|apos);/g, (entity) => XML_ENTITY_MAP[entity]);
}

/**
 * Dependency-free parser for standard sitemap.xml (<urlset>) and <sitemapindex> files.
 */
export function parseSitemapXml(
  xmlText: string,
  rootOrigin: string
): { urls: string[]; nestedSitemaps: string[] } {
  const urls: string[] = [];
  const nestedSitemaps: string[] = [];
  const seenUrls = new Set<string>();
  const seenNested = new Set<string>();

  const sitemapBlockRe = /<sitemap\b[^>]*>([\s\S]*?)<\/sitemap>/gi;
  let smMatch: RegExpExecArray | null;
  while ((smMatch = sitemapBlockRe.exec(xmlText)) !== null) {
    const locMatch = /<loc\b[^>]*>([\s\S]*?)<\/loc>/i.exec(smMatch[1]);
    if (!locMatch) continue;
    const norm = normalizeCrawlUrl(unescapeXmlEntities(locMatch[1].trim()));
    if (norm && isSameOrigin(norm, rootOrigin) && !seenNested.has(norm)) {
      seenNested.add(norm);
      nestedSitemaps.push(norm);
    }
  }

  const urlBlockRe = /<url\b[^>]*>([\s\S]*?)<\/url>/gi;
  let urlMatch: RegExpExecArray | null;
  while ((urlMatch = urlBlockRe.exec(xmlText)) !== null) {
    const locMatch = /<loc\b[^>]*>([\s\S]*?)<\/loc>/i.exec(urlMatch[1]);
    if (!locMatch) continue;
    const norm = normalizeCrawlUrl(unescapeXmlEntities(locMatch[1].trim()));
    if (norm && isSameOrigin(norm, rootOrigin) && !seenUrls.has(norm)) {
      seenUrls.add(norm);
      urls.push(norm);
    }
  }

  return { urls, nestedSitemaps };
}

export function parseRobotsTxtSitemaps(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*sitemap\s*:\s*(\S+)/i.exec(line);
    if (!m) continue;
    const norm = normalizeCrawlUrl(m[1]);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

export interface SitemapTreeNode {
  key: string;
  label: string;
  fullPath: string;
  node?: SitemapNode;
  children: SitemapTreeNode[];
  rolledUpStatus: SitemapNodeStatus;
  totalAssets: number;
  errorCount: number;
  warningCount: number;
  infoCount: number;
}

function worseStatus(a: SitemapNodeStatus, b: SitemapNodeStatus): SitemapNodeStatus {
  const rank: Record<SitemapNodeStatus, number> = {
    pending: 0,
    skipped: 1,
    ok: 2,
    visiting: 3,
    warning: 4,
    error: 5
  };
  return rank[b] > rank[a] ? b : a;
}

/**
 * Organizes discovered SitemapNode records into a collapsible URL-path tree
 * with rolled-up status, screenshot counts, and finding counts.
 */
export function buildSitemapTree(nodes: SitemapNode[]): SitemapTreeNode[] {
  const root: SitemapTreeNode = {
    key: '/',
    label: '/',
    fullPath: '/',
    children: [],
    rolledUpStatus: 'pending',
    totalAssets: 0,
    errorCount: 0,
    warningCount: 0,
    infoCount: 0
  };

  const ensureChild = (parent: SitemapTreeNode, segment: string, fullPath: string): SitemapTreeNode => {
    let child = parent.children.find((c) => c.key === segment);
    if (!child) {
      child = {
        key: segment,
        label: segment,
        fullPath,
        children: [],
        rolledUpStatus: 'pending',
        totalAssets: 0,
        errorCount: 0,
        warningCount: 0,
        infoCount: 0
      };
      parent.children.push(child);
    }
    return child;
  };

  for (const node of nodes) {
    let parsed: URL;
    try {
      parsed = new URL(node.url);
    } catch {
      continue;
    }
    const rawSegs = parsed.pathname.split('/').filter(Boolean);
    const labelSegs = parsed.search ? [...rawSegs, parsed.search] : rawSegs;

    if (labelSegs.length === 0) {
      root.label = parsed.host;
      root.node = node;
      continue;
    }

    if (!root.label || root.label === '/') {
      root.label = parsed.host;
    }

    let cursor = root;
    let builtPath = '';
    for (let i = 0; i < labelSegs.length; i++) {
      const seg = labelSegs[i];
      builtPath = seg.startsWith('?') ? `${builtPath}${seg}` : `${builtPath}/${seg}`;
      cursor = ensureChild(cursor, seg, builtPath || '/');
    }
    cursor.node = node;
  }

  const rollup = (item: SitemapTreeNode): void => {
    let status: SitemapNodeStatus = item.node?.status ?? 'pending';
    let totalAssets = item.node?.assetIds.length ?? 0;
    let errorCount = item.node?.findings.filter((f) => f.level === 'error').length ?? 0;
    let warningCount = item.node?.findings.filter((f) => f.level === 'warning').length ?? 0;
    let infoCount = item.node?.findings.filter((f) => f.level === 'info').length ?? 0;

    item.children.sort((a, b) => a.label.localeCompare(b.label));
    for (const child of item.children) {
      rollup(child);
      status = worseStatus(status, child.rolledUpStatus);
      totalAssets += child.totalAssets;
      errorCount += child.errorCount;
      warningCount += child.warningCount;
      infoCount += child.infoCount;
    }

    item.rolledUpStatus = status;
    item.totalAssets = totalAssets;
    item.errorCount = errorCount;
    item.warningCount = warningCount;
    item.infoCount = infoCount;
  };

  rollup(root);
  return root.node || root.children.length > 0 ? [root] : [];
}
