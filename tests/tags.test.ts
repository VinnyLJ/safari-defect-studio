import { describe, expect, it } from 'vitest';
import { aggregateTagUsage, filterAssets, normalizeTag, parseTagInput } from '../src/shared/tags';
import { createDefaultReportDraft, type CaptureAsset, type CaptureSession } from '../src/shared/types';

function makeSession(id: string, name: string): CaptureSession {
  return {
    id,
    name,
    createdAt: 1000,
    updatedAt: 1000,
    report: createDefaultReportDraft(),
    assetOrder: []
  };
}

function makeAsset(
  id: string,
  sessionId: string,
  opts: Partial<CaptureAsset> & { title?: string; url?: string } = {}
): CaptureAsset {
  return {
    id,
    sessionId,
    kind: opts.kind ?? 'image',
    name: opts.name ?? id,
    mimeType: opts.mimeType ?? 'image/png',
    width: 1280,
    height: 800,
    blobKey: `b_${id}`,
    annotations: [],
    folderId: opts.folderId ?? null,
    tags: opts.tags ?? [],
    metadata: {
      url: opts.url ?? 'https://example.com/',
      title: opts.title ?? 'Home',
      capturedAt: '2026-12-24T12:00:00Z',
      viewportWidth: 1280,
      viewportHeight: 800,
      dpr: 2,
      userAgent: 'Safari',
      mode: 'visible'
    },
    createdAt: 1000
  };
}

describe('tags & metadata utilities', () => {
  it('normalizes and parses comma-separated tags', () => {
    expect(normalizeTag('  A11y Check!!  ')).toBe('a11y-check');
    expect(parseTagInput('Mobile, a11y, MOBILE, nav bar')).toEqual(['mobile', 'a11y', 'nav-bar']);
  });

  it('aggregates tag usage across multiple project sessions', () => {
    const sessions = [makeSession('s1', 'Checkout QA'), makeSession('s2', 'Profile QA')];
    const assets = [
      makeAsset('a1', 's1', { tags: ['mobile', 'a11y'] }),
      makeAsset('a2', 's1', { tags: ['mobile'] }),
      makeAsset('a3', 's2', { tags: ['mobile', 'nav'] })
    ];

    const stats = aggregateTagUsage(sessions, assets, 's1');
    expect(stats[0]).toMatchObject({
      tag: 'mobile',
      totalCount: 3,
      sessionCount: 2,
      activeSessionCount: 2
    });
    expect(stats[0].sessions.map((s) => `${s.sessionName}:${s.count}`)).toEqual([
      'Checkout QA:2',
      'Profile QA:1'
    ]);
    expect(stats.find((s) => s.tag === 'nav')?.activeSessionCount).toBe(0);
  });

  it('filters assets by folder, tag, and search text', () => {
    const assets = [
      makeAsset('a1', 's1', { name: 'Header Mobile', folderId: 'f1', tags: ['mobile', 'nav'], url: 'https://app.test/home' }),
      makeAsset('a2', 's1', { name: 'Footer Desktop', folderId: null, tags: ['desktop'], url: 'https://app.test/about' })
    ];

    expect(filterAssets(assets, { folderId: 'f1' }).map((a) => a.id)).toEqual(['a1']);
    expect(filterAssets(assets, { folderId: 'ungrouped' }).map((a) => a.id)).toEqual(['a2']);
    expect(filterAssets(assets, { tag: 'MOBILE' }).map((a) => a.id)).toEqual(['a1']);
    expect(filterAssets(assets, { text: 'about' }).map((a) => a.id)).toEqual(['a2']);
  });
});
