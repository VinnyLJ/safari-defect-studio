import {
  createId,
  type CaptureAsset,
  type CaptureSession,
  type QaChecklistItem,
  type QaComment,
  type QaGuide,
  type QaItemStatus,
  type SitemapNode,
  type SitemapRun
} from './types';

export interface QaSummary {
  total: number;
  untested: number;
  ok: number;
  open: number;
  issue: number;
  na: number;
  completed: number;
  completionPct: number;
  verdict: 'pass' | 'attention' | 'issues' | 'incomplete';
  verdictLabel: string;
  linkedAssetCount: number;
  commentCount: number;
}

export interface ParsedQaImport {
  title: string;
  source: NonNullable<QaGuide['source']>;
  items: QaChecklistItem[];
}

export function normalizeQaStatus(raw?: string | null): QaItemStatus {
  const val = (raw ?? '').trim().toLowerCase();
  if (!val) return 'untested';
  if (['ok', 'pass', 'passed', 'done', 'verified', 'green', 'x', 'check'].includes(val)) return 'ok';
  if (['open', 'question', 'warn', 'warning', 'note', 'review', 'pending-review', '?', 'aware'].includes(val)) {
    return 'open';
  }
  if (['issue', 'fail', 'failed', 'bug', 'defect', 'error', 'blocked', '!'].includes(val)) return 'issue';
  if (['na', 'n/a', 'skip', 'skipped', 'not-applicable'].includes(val)) return 'na';
  return 'untested';
}

export function statusDisplayLabel(status: QaItemStatus): string {
  switch (status) {
    case 'ok':
      return 'OK';
    case 'open':
      return 'Open Item';
    case 'issue':
      return 'Issue Found';
    case 'na':
      return 'N/A';
    default:
      return 'Untested';
  }
}

function titleFromFilename(filename?: string): string {
  if (!filename) return 'Imported QA Guide';
  return (
    filename
      .replace(/\.[^.]+$/, '')
      .replace(/[-_]+/g, ' ')
      .trim() || 'Imported QA Guide'
  );
}

function makeItem(
  partial: Partial<QaChecklistItem> & { title: string; section?: string }
): QaChecklistItem {
  const now = Date.now();
  return {
    id: partial.id ?? createId('qai'),
    section: partial.section?.trim() || 'General',
    title: partial.title.trim(),
    description: partial.description?.trim() || undefined,
    expected: partial.expected?.trim() || undefined,
    targetUrl: partial.targetUrl?.trim() || undefined,
    status: partial.status ?? 'untested',
    comments: Array.isArray(partial.comments) ? partial.comments : [],
    assetIds: Array.isArray(partial.assetIds) ? partial.assetIds : [],
    tags: Array.isArray(partial.tags) ? partial.tags : undefined,
    updatedAt: partial.updatedAt ?? now
  };
}

/**
 * Minimal quote-aware CSV parser (handles RFC-4180 double-quoted fields and escaped quotes).
 */
export function parseCsvRows(raw: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function parseJsonImport(raw: string, filename?: string): ParsedQaImport | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.items)) {
      const items = obj.items
        .map((entry) => {
          if (!entry || typeof entry !== 'object') return null;
          const e = entry as Record<string, unknown>;
          const title = String(e.title ?? e.task ?? e.name ?? '').trim();
          if (!title) return null;
          return makeItem({
            section: typeof e.section === 'string' ? e.section : 'General',
            title,
            description: typeof e.description === 'string' ? e.description : undefined,
            expected: typeof e.expected === 'string' ? e.expected : undefined,
            targetUrl:
              typeof e.targetUrl === 'string'
                ? e.targetUrl
                : typeof e.url === 'string'
                  ? e.url
                  : undefined,
            status: normalizeQaStatus(typeof e.status === 'string' ? e.status : undefined),
            comments: Array.isArray(e.comments)
              ? (e.comments as QaComment[]).filter((c) => c && typeof c.text === 'string')
              : [],
            tags: Array.isArray(e.tags) ? e.tags.map(String) : undefined
          });
        })
        .filter((item): item is QaChecklistItem => item !== null);
      return {
        title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : titleFromFilename(filename),
        source: 'json',
        items
      };
    }
  }

  if (Array.isArray(parsed)) {
    const items = parsed
      .map((entry) => {
        if (typeof entry === 'string') {
          const title = entry.trim();
          return title ? makeItem({ title }) : null;
        }
        if (!entry || typeof entry !== 'object') return null;
        const e = entry as Record<string, unknown>;
        const title = String(e.title ?? e.task ?? e.name ?? '').trim();
        if (!title) return null;
        return makeItem({
          section: typeof e.section === 'string' ? e.section : typeof e.group === 'string' ? e.group : 'General',
          title,
          description: typeof e.description === 'string' ? e.description : undefined,
          expected: typeof e.expected === 'string' ? e.expected : undefined,
          targetUrl:
            typeof e.targetUrl === 'string'
              ? e.targetUrl
              : typeof e.url === 'string'
                ? e.url
                : undefined,
          status: normalizeQaStatus(typeof e.status === 'string' ? e.status : undefined)
        });
      })
      .filter((item): item is QaChecklistItem => item !== null);
    return {
      title: titleFromFilename(filename),
      source: 'json',
      items
    };
  }

  return null;
}

function parseCsvImport(raw: string, filename?: string): ParsedQaImport {
  const rows = parseCsvRows(raw);
  if (rows.length === 0) {
    return { title: titleFromFilename(filename), source: 'csv', items: [] };
  }

  const header = rows[0].map((h) => h.toLowerCase());
  const findCol = (aliases: string[]): number => header.findIndex((h) => aliases.includes(h));

  const titleIdx = findCol(['title', 'task', 'name', 'item', 'check']);
  const sectionIdx = findCol(['section', 'group', 'category', 'area']);
  const descIdx = findCol(['description', 'desc', 'notes', 'details']);
  const expectedIdx = findCol(['expected', 'acceptance', 'criteria']);
  const urlIdx = findCol(['url', 'targeturl', 'target_url', 'page', 'link']);
  const statusIdx = findCol(['status', 'state', 'result']);

  const hasHeader = titleIdx >= 0 || sectionIdx >= 0 || statusIdx >= 0;
  const dataRows = hasHeader ? rows.slice(1) : rows;

  const items: QaChecklistItem[] = [];
  for (const r of dataRows) {
    const title = (hasHeader ? r[titleIdx >= 0 ? titleIdx : 0] : r[0])?.trim();
    if (!title) continue;
    items.push(
      makeItem({
        section: hasHeader && sectionIdx >= 0 ? r[sectionIdx] : 'General',
        title,
        description: hasHeader && descIdx >= 0 ? r[descIdx] : undefined,
        expected: hasHeader && expectedIdx >= 0 ? r[expectedIdx] : undefined,
        targetUrl: hasHeader && urlIdx >= 0 ? r[urlIdx] : undefined,
        status: hasHeader && statusIdx >= 0 ? normalizeQaStatus(r[statusIdx]) : 'untested'
      })
    );
  }

  return { title: titleFromFilename(filename), source: 'csv', items };
}

function parseMarkdownImport(raw: string, filename?: string): ParsedQaImport {
  const lines = raw.split(/\r?\n/);
  let title = titleFromFilename(filename);
  let currentSection = 'General';
  const items: QaChecklistItem[] = [];
  let seenH1 = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const h1 = line.match(/^#\s+(.+)$/);
    if (h1 && !seenH1) {
      title = h1[1].trim();
      seenH1 = true;
      continue;
    }

    const heading = line.match(/^#{1,4}\s+(.+)$/);
    if (heading) {
      currentSection = heading[1].trim();
      continue;
    }

    const checkbox = line.match(/^[-*+]\s+\[([ xX!?])\]\s+(.+)$/);
    if (checkbox) {
      const marker = checkbox[1];
      const status: QaItemStatus =
        marker === 'x' || marker === 'X'
          ? 'ok'
          : marker === '!'
            ? 'issue'
            : marker === '?'
              ? 'open'
              : 'untested';
      items.push(makeItem({ section: currentSection, title: checkbox[2].trim(), status }));
      continue;
    }

    const bullet = line.match(/^[-*+]\s+(.+)$/);
    if (bullet) {
      items.push(makeItem({ section: currentSection, title: bullet[1].trim() }));
      continue;
    }

    const numbered = line.match(/^\d+[.)]\s+(.+)$/);
    if (numbered) {
      items.push(makeItem({ section: currentSection, title: numbered[1].trim() }));
      continue;
    }
  }

  return { title, source: 'markdown', items };
}

function parsePlainTextImport(raw: string, filename?: string): ParsedQaImport {
  const items = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((title) => makeItem({ section: 'General', title }));

  return { title: titleFromFilename(filename), source: 'text', items };
}

export function parseQaImport(raw: string, filename?: string): ParsedQaImport {
  const trimmed = raw.trim();
  const ext = filename?.toLowerCase().split('.').pop();

  if (!trimmed) {
    return { title: titleFromFilename(filename), source: 'text', items: [] };
  }

  if (ext === 'json' || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const jsonParsed = parseJsonImport(trimmed, filename);
    if (jsonParsed) return jsonParsed;
  }

  if (ext === 'csv') {
    return parseCsvImport(trimmed, filename);
  }

  if (
    ext === 'md' ||
    ext === 'markdown' ||
    /^#{1,4}\s+/m.test(trimmed) ||
    /^[-*+]\s+\[[ xX!?]\]/m.test(trimmed) ||
    /^[-*+]\s+/m.test(trimmed) ||
    /^\d+[.)]\s+/m.test(trimmed)
  ) {
    const mdParsed = parseMarkdownImport(trimmed, filename);
    if (mdParsed.items.length > 0) return mdParsed;
  }

  if (!ext && trimmed.includes(',') && /^(section|group|title|task|name|status)\b/i.test(trimmed)) {
    return parseCsvImport(trimmed, filename);
  }

  return parsePlainTextImport(trimmed, filename);
}

export function computeQaSummary(guide: QaGuide): QaSummary {
  const counts = { untested: 0, ok: 0, open: 0, issue: 0, na: 0 };
  const uniqueAssets = new Set<string>();
  let commentCount = 0;

  for (const item of guide.items) {
    counts[item.status] = (counts[item.status] ?? 0) + 1;
    commentCount += item.comments.length;
    for (const id of item.assetIds) {
      uniqueAssets.add(id);
    }
  }

  const total = guide.items.length;
  const completed = total - counts.untested;
  const completionPct = total === 0 ? 0 : Math.round((completed / total) * 100);

  let verdict: QaSummary['verdict'] = 'incomplete';
  let verdictLabel = 'No items yet';

  if (total === 0) {
    verdict = 'incomplete';
    verdictLabel = 'No items yet';
  } else if (counts.issue > 0) {
    verdict = 'issues';
    verdictLabel = `${counts.issue} ${counts.issue === 1 ? 'Issue' : 'Issues'} Found`;
  } else if (counts.open > 0) {
    verdict = 'attention';
    verdictLabel = `${counts.open} Open ${counts.open === 1 ? 'Item' : 'Items'}`;
  } else if (counts.untested > 0) {
    verdict = 'incomplete';
    verdictLabel = `${completed}/${total} Reviewed`;
  } else {
    verdict = 'pass';
    verdictLabel = 'Everything Appears OK';
  }

  return {
    total,
    ...counts,
    completed,
    completionPct,
    verdict,
    verdictLabel,
    linkedAssetCount: uniqueAssets.size,
    commentCount
  };
}

export function buildGuideFromSitemapNodes(
  sessionId: string,
  nodes: SitemapNode[],
  title = 'Sitemap QA Checklist'
): QaGuide {
  const now = Date.now();
  const items: QaChecklistItem[] = nodes.map((node) => {
    let section = 'Pages';
    try {
      const seg = new URL(node.url).pathname.split('/').filter(Boolean)[0];
      if (seg) section = seg.charAt(0).toUpperCase() + seg.slice(1);
    } catch {
      // keep default
    }

    const status: QaItemStatus =
      node.status === 'error'
        ? 'issue'
        : node.status === 'warning'
          ? 'open'
          : node.status === 'ok'
            ? 'ok'
            : node.status === 'skipped'
              ? 'na'
              : 'untested';

    const comments: QaComment[] = node.findings.map((f) => ({
      id: createId('qac'),
      kind: f.level === 'error' ? 'issue' : f.level === 'warning' ? 'question' : 'note',
      text: `[${f.code}] ${f.message}`,
      createdAt: node.visitedAt ?? now
    }));

    return makeItem({
      section,
      title: node.title?.trim() || node.url,
      targetUrl: node.url,
      status,
      comments,
      assetIds: [...node.assetIds]
    });
  });

  return {
    id: createId('qag'),
    sessionId,
    title,
    description: 'Generated from discovered sitemap crawl.',
    source: 'sitemap',
    items,
    createdAt: now,
    updatedAt: now
  };
}

/**
 * Template-free fallback: synthesizes a dual-layer report guide directly from
 * a project's collected captures, callouts, video notes, and optional sitemap runs
 * when no QA checklist/guide template was created or uploaded.
 */
export function synthesizeReportGuideFromSession(
  session: CaptureSession,
  assets: CaptureAsset[],
  sitemapRuns: SitemapRun[] = []
): QaGuide {
  const now = Date.now();
  const folderMap = new Map((session.folders ?? []).map((f) => [f.id, f.name]));
  const items: QaChecklistItem[] = [];

  for (const asset of assets) {
    const folderName = asset.folderId ? folderMap.get(asset.folderId) : undefined;
    const section = folderName || 'Collected Evidence';

    const comments: QaComment[] = [];
    for (const ann of asset.annotations) {
      if (ann.type === 'callout' && ann.note?.trim()) {
        comments.push({
          id: createId('qac'),
          kind: 'issue',
          text: `Callout #${ann.number}: ${ann.note.trim()}`,
          createdAt: asset.createdAt
        });
      }
    }
    for (const vn of asset.videoNotes ?? []) {
      comments.push({
        id: createId('qac'),
        kind: vn.category === 'defect' ? 'issue' : vn.category === 'guidance' ? 'question' : 'note',
        text: `[${vn.timeSec.toFixed(1)}s ${vn.category}] ${vn.text}`,
        createdAt: asset.createdAt
      });
    }

    const hasIssue = comments.some((c) => c.kind === 'issue');
    const hasOpen = comments.some((c) => c.kind === 'question');
    const status: QaItemStatus = hasIssue ? 'issue' : hasOpen ? 'open' : 'ok';

    items.push(
      makeItem({
        section,
        title: asset.name,
        description: `${asset.metadata.viewportWidth}×${asset.metadata.viewportHeight} (${asset.kind === 'video' ? 'Recording' : asset.metadata.mode})`,
        targetUrl: asset.metadata.url || undefined,
        status,
        comments,
        assetIds: [asset.id],
        tags: asset.tags
      })
    );
  }

  for (const run of sitemapRuns) {
    for (const node of run.nodes) {
      if (node.findings.length === 0) continue;
      const hasErr = node.findings.some((f) => f.level === 'error');
      const status: QaItemStatus = hasErr ? 'issue' : 'open';
      items.push(
        makeItem({
          section: 'Sitemap Findings',
          title: node.title?.trim() || node.url,
          targetUrl: node.url,
          status,
          comments: node.findings.map((f) => ({
            id: createId('qac'),
            kind: f.level === 'error' ? 'issue' : f.level === 'warning' ? 'question' : 'note',
            text: `[${f.code}] ${f.message}`,
            createdAt: node.visitedAt ?? run.updatedAt
          })),
          assetIds: [...node.assetIds]
        })
      );
    }
  }

  return {
    id: `synth_${session.id}`,
    sessionId: session.id,
    title: `${session.name} — Compiled Findings`,
    description: session.description || 'Auto-compiled from collected project captures and notes (no QA template provided).',
    source: 'synthesized',
    items,
    createdAt: session.createdAt || now,
    updatedAt: now
  };
}
