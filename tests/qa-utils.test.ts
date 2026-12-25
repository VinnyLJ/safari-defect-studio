import { describe, expect, it } from 'vitest';
import {
  buildGuideFromSitemapNodes,
  computeQaSummary,
  parseCsvRows,
  parseQaImport,
  synthesizeReportGuideFromSession
} from '../src/shared/qa-utils';
import {
  createDefaultReportDraft,
  type CaptureAsset,
  type CaptureSession,
  type SitemapRun
} from '../src/shared/types';

describe('qa-utils', () => {
  it('parses Markdown checklists with sections and status markers', () => {
    const md = [
      '# Checkout Regression',
      '## Header',
      '- [x] Logo links to home',
      '- [?] Search focus ring visible',
      '## Payment',
      '- [!] Promo code applies discount',
      '- [ ] Receipt email triggers'
    ].join('\n');

    const parsed = parseQaImport(md, 'regression.md');
    expect(parsed.source).toBe('markdown');
    expect(parsed.title).toBe('Checkout Regression');
    expect(parsed.items).toHaveLength(4);
    expect(parsed.items[0]).toMatchObject({ section: 'Header', status: 'ok' });
    expect(parsed.items[1]).toMatchObject({ section: 'Header', status: 'open' });
    expect(parsed.items[2]).toMatchObject({ section: 'Payment', status: 'issue' });
    expect(parsed.items[3]).toMatchObject({ section: 'Payment', status: 'untested' });
  });

  it('parses CSV with quoted commas and header detection', () => {
    const csv = [
      'section,title,expected,url,status',
      '"Checkout","Promo, gift card field","Applies total reduction","https://example.com/checkout","fail"',
      '"Nav","Mobile drawer","Opens smoothly","https://example.com/","pass"'
    ].join('\n');

    expect(parseCsvRows(csv)).toHaveLength(3);
    const parsed = parseQaImport(csv, 'suite.csv');
    expect(parsed.source).toBe('csv');
    expect(parsed.items[0].title).toBe('Promo, gift card field');
    expect(parsed.items[0].status).toBe('issue');
    expect(parsed.items[1].status).toBe('ok');
  });

  it('parses JSON guide and plain text lists', () => {
    const jsonParsed = parseQaImport(
      JSON.stringify({
        title: 'API Smoke',
        items: [{ section: 'Auth', title: 'Login redirects', status: 'open' }]
      }),
      'smoke.json'
    );
    expect(jsonParsed.source).toBe('json');
    expect(jsonParsed.title).toBe('API Smoke');
    expect(jsonParsed.items[0].status).toBe('open');

    const textParsed = parseQaImport('Check footer\nCheck pricing page');
    expect(textParsed.source).toBe('text');
    expect(textParsed.items).toHaveLength(2);
  });

  it('computes summary verdicts correctly', () => {
    const base = parseQaImport('- [x] A\n- [x] B', 'ok.md');
    expect(
      computeQaSummary({
        id: 'g1',
        sessionId: 's1',
        title: 'Ok',
        items: base.items,
        createdAt: 1,
        updatedAt: 1
      }).verdict
    ).toBe('pass');

    const open = parseQaImport('- [x] A\n- [?] B', 'open.md');
    expect(
      computeQaSummary({
        id: 'g2',
        sessionId: 's1',
        title: 'Open',
        items: open.items,
        createdAt: 1,
        updatedAt: 1
      }).verdict
    ).toBe('attention');

    const issue = parseQaImport('- [?] A\n- [!] B', 'issue.md');
    expect(
      computeQaSummary({
        id: 'g3',
        sessionId: 's1',
        title: 'Issue',
        items: issue.items,
        createdAt: 1,
        updatedAt: 1
      }).verdict
    ).toBe('issues');
  });

  it('synthesizes a template-free report guide from session captures and sitemap findings', () => {
    const session: CaptureSession = {
      id: 's1',
      name: 'Release Audit',
      description: 'No QA guide provided',
      folders: [{ id: 'f1', name: 'Checkout', createdAt: 1 }],
      createdAt: 1,
      updatedAt: 2,
      report: createDefaultReportDraft(),
      assetOrder: ['a1', 'a2']
    };
    const assets: CaptureAsset[] = [
      {
        id: 'a1',
        sessionId: 's1',
        kind: 'image',
        name: 'Promo Bug',
        mimeType: 'image/png',
        width: 800,
        height: 600,
        blobKey: 'b1',
        folderId: 'f1',
        annotations: [{ id: 'c1', type: 'callout', x: 10, y: 10, number: 1, note: 'Clipped badge', color: '#f43f5e', size: 16 }],
        metadata: {
          url: 'https://example.com/checkout',
          title: 'Checkout',
          capturedAt: '2026-12-24T12:00:00Z',
          viewportWidth: 390,
          viewportHeight: 844,
          dpr: 2,
          userAgent: 'Safari/27.3',
          mode: 'visible'
        },
        createdAt: 10
      },
      {
        id: 'a2',
        sessionId: 's1',
        kind: 'image',
        name: 'Home Clean',
        mimeType: 'image/png',
        width: 1280,
        height: 800,
        blobKey: 'b2',
        annotations: [],
        metadata: {
          url: 'https://example.com/',
          title: 'Home',
          capturedAt: '2026-12-24T12:01:00Z',
          viewportWidth: 1280,
          viewportHeight: 800,
          dpr: 1,
          userAgent: 'Safari/27.3',
          mode: 'visible'
        },
        createdAt: 20
      }
    ];
    const runs: SitemapRun[] = [
      {
        id: 'r1',
        sessionId: 's1',
        rootOrigin: 'https://example.com',
        createdAt: 1,
        updatedAt: 2,
        status: 'completed',
        config: {
          seedUrl: 'https://example.com',
          useSitemapXml: true,
          crawlLinks: true,
          maxPages: 5,
          maxDepth: 2,
          excludePatterns: [],
          captureScreenshots: false,
          captureMode: 'visible',
          presetIds: [],
          settleMs: 300
        },
        nodes: [
          {
            id: 'n1',
            url: 'https://example.com/broken',
            normalizedUrl: 'https://example.com/broken',
            depth: 1,
            source: 'link',
            title: 'Broken Page',
            status: 'error',
            findings: [{ level: 'error', code: 'http-404', message: 'Not found' }],
            assetIds: []
          }
        ]
      }
    ];

    const guide = synthesizeReportGuideFromSession(session, assets, runs);
    expect(guide.source).toBe('synthesized');
    expect(guide.items).toHaveLength(3);
    expect(guide.items[0]).toMatchObject({ section: 'Checkout', status: 'issue' });
    expect(guide.items[1]).toMatchObject({ section: 'Collected Evidence', status: 'ok' });
    expect(guide.items[2]).toMatchObject({ section: 'Sitemap Findings', status: 'issue' });

    const fromSitemap = buildGuideFromSitemapNodes('s1', runs[0].nodes);
    expect(fromSitemap.source).toBe('sitemap');
    expect(fromSitemap.items[0].status).toBe('issue');
  });
});
