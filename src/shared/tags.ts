import type { CaptureAsset, CaptureSession } from './types';

export function normalizeTag(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._:/-]+/g, '')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function normalizeTags(tags: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of tags) {
    const norm = normalizeTag(t);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

export function parseTagInput(raw: string): string[] {
  if (!raw.trim()) return [];
  return normalizeTags(raw.split(/[,\n]+/));
}

export interface TagSessionBreakdown {
  sessionId: string;
  sessionName: string;
  count: number;
}

export interface TagUsageStat {
  tag: string;
  totalCount: number;
  sessionCount: number;
  activeSessionCount: number;
  sessions: TagSessionBreakdown[];
  assetIds: string[];
}

export function aggregateTagUsage(
  sessions: CaptureSession[],
  assets: CaptureAsset[],
  activeSessionId?: string
): TagUsageStat[] {
  const sessionNameMap = new Map<string, string>();
  for (const s of sessions) {
    sessionNameMap.set(s.id, s.name);
  }

  const map = new Map<
    string,
    {
      totalCount: number;
      activeSessionCount: number;
      bySession: Map<string, number>;
      assetIds: string[];
    }
  >();

  for (const asset of assets) {
    const tags = normalizeTags(asset.tags ?? []);
    for (const tag of tags) {
      let entry = map.get(tag);
      if (!entry) {
        entry = { totalCount: 0, activeSessionCount: 0, bySession: new Map(), assetIds: [] };
        map.set(tag, entry);
      }
      entry.totalCount += 1;
      if (activeSessionId && asset.sessionId === activeSessionId) {
        entry.activeSessionCount += 1;
      }
      entry.bySession.set(asset.sessionId, (entry.bySession.get(asset.sessionId) ?? 0) + 1);
      entry.assetIds.push(asset.id);
    }
  }

  const stats: TagUsageStat[] = [];
  for (const [tag, entry] of map.entries()) {
    const breakdown: TagSessionBreakdown[] = [];
    for (const [sessionId, count] of entry.bySession.entries()) {
      breakdown.push({
        sessionId,
        sessionName: sessionNameMap.get(sessionId) ?? 'Unknown Project',
        count
      });
    }
    breakdown.sort((a, b) => b.count - a.count || a.sessionName.localeCompare(b.sessionName));
    stats.push({
      tag,
      totalCount: entry.totalCount,
      sessionCount: breakdown.length,
      activeSessionCount: entry.activeSessionCount,
      sessions: breakdown,
      assetIds: entry.assetIds
    });
  }

  return stats.sort(
    (a, b) =>
      b.totalCount - a.totalCount ||
      b.activeSessionCount - a.activeSessionCount ||
      a.tag.localeCompare(b.tag)
  );
}

export interface AssetFilterQuery {
  text?: string;
  folderId?: string | 'ungrouped' | 'all';
  tag?: string;
  kind?: 'all' | 'image' | 'video';
}

export function filterAssets(assets: CaptureAsset[], query: AssetFilterQuery): CaptureAsset[] {
  const needle = (query.text ?? '').trim().toLowerCase();
  const tagFilter = query.tag ? normalizeTag(query.tag) : '';
  const folderFilter = query.folderId ?? 'all';
  const kindFilter = query.kind ?? 'all';

  return assets.filter((asset) => {
    if (kindFilter !== 'all' && asset.kind !== kindFilter) return false;

    if (folderFilter === 'ungrouped') {
      if (asset.folderId) return false;
    } else if (folderFilter !== 'all') {
      if (asset.folderId !== folderFilter) return false;
    }

    const tags = normalizeTags(asset.tags ?? []);
    if (tagFilter && !tags.includes(tagFilter)) return false;

    if (needle) {
      const hay = [
        asset.name,
        asset.metadata.title,
        asset.metadata.url,
        asset.metadata.presetName ?? '',
        ...tags
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(needle)) return false;
    }

    return true;
  });
}
