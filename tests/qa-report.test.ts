import { describe, expect, it } from 'vitest';
import {
  createDefaultReportDraft,
  type CaptureAsset,
  type CaptureSession,
  type QaGuide
} from '../src/shared/types';
import {
  generateQaDetailedMarkdown,
  generateQaHtmlReport,
  generateQaOverviewMarkdown
} from '../src/studio/qa-report';

const session: CaptureSession = {
  id: 's1',
  name: 'Q4 Audit',
  description: 'Safari regression run',
  createdAt: 1000,
  updatedAt: 2000,
  assetOrder: ['a1'],
  report: createDefaultReportDraft()
};

const assets: CaptureAsset[] = [
  {
    id: 'a1',
    sessionId: 's1',
    kind: 'image',
    name: 'Promo Mobile',
    mimeType: 'image/png',
    width: 750,
    height: 1624,
    blobKey: 'b1',
    annotations: [
      { id: 'c1', type: 'callout', x: 20, y: 20, number: 1, note: 'Discount line overflows', color: '#f43f5e', size: 16 }
    ],
    metadata: {
      url: 'https://example.com/checkout',
      title: 'Checkout',
      capturedAt: '2026-12-24T12:00:00Z',
      viewportWidth: 375,
      viewportHeight: 812,
      dpr: 2,
      userAgent: 'Safari/27.3',
      mode: 'visible'
    },
    createdAt: 1500
  }
];

const guide: QaGuide = {
  id: 'g1',
  sessionId: 's1',
  title: 'Checkout Guide <script>alert(1)</script>',
  source: 'markdown',
  createdAt: 1000,
  updatedAt: 2000,
  items: [
    {
      id: 'i1',
      section: 'Checkout',
      title: 'Promo code applies',
      expected: 'Subtotal updates immediately',
      targetUrl: 'https://example.com/checkout',
      status: 'issue',
      comments: [{ id: 'cm1', kind: 'issue', text: 'Failed on Safari <b>27</b>', createdAt: 1600 }],
      assetIds: ['a1'],
      updatedAt: 1600
    },
    {
      id: 'i2',
      section: 'Header',
      title: 'Logo navigates home',
      status: 'ok',
      comments: [],
      assetIds: [],
      updatedAt: 1700
    }
  ]
};

describe('qa-report', () => {
  it('generates lightweight overview markdown for GitHub, Jira, and Slack', () => {
    const gh = generateQaOverviewMarkdown(session, guide, assets, { a1: 'promo-mobile.png' }, 'github');
    expect(gh).toContain('## [QA Overview]');
    expect(gh).toContain('1 Issue Found');
    expect(gh).toContain('Items Requiring Attention');
    expect(gh).toContain('`promo-mobile.png`');

    const jira = generateQaOverviewMarkdown(session, guide, assets, { a1: 'promo-mobile.png' }, 'jira');
    expect(jira).toContain('h2. [QA Overview]');
    expect(jira).toContain('{{promo-mobile.png}}');

    const slack = generateQaOverviewMarkdown(session, guide, assets, { a1: 'promo-mobile.png' }, 'slack');
    expect(slack).toContain('*[QA Overview]');
  });

  it('generates supplemental detailed markdown with comments and callouts', () => {
    const md = generateQaDetailedMarkdown(session, guide, assets, { a1: 'Checkout/promo-mobile.png' }, 'github');
    expect(md).toContain('Supplemental Findings & Evidence');
    expect(md).toContain('Subtotal updates immediately');
    expect(md).toContain('Callout #1: Discount line overflows');
    expect(md).toContain('`Checkout/promo-mobile.png`');
  });

  it('generates escaped HTML report with embedded base64 preview AND file/ZIP path reference', () => {
    const html = generateQaHtmlReport(
      session,
      guide,
      assets,
      { a1: 'Checkout/promo-mobile.png' },
      { a1: 'data:image/png;base64,AAAA' }
    );
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('Failed on Safari &lt;b&gt;27&lt;/b&gt;');
    expect(html).toContain('data:image/png;base64,AAAA');
    expect(html).toContain('File / ZIP path:');
    expect(html).toContain('Checkout/promo-mobile.png');
  });
});
