import { describe, expect, it } from 'vitest';
import { createDefaultReportDraft, type CaptureAsset, type CaptureSession } from '../src/shared/types';
import { generateReportMarkdown } from '../src/studio/report-formatter';

const session: CaptureSession = {
  id: 's1',
  name: 'Checkout Review',
  createdAt: 1000,
  updatedAt: 2000,
  assetOrder: ['a1', 'a2'],
  report: {
    ...createDefaultReportDraft(),
    title: 'Button overlaps subtotal',
    severity: 'high',
    component: 'Checkout',
    summary: 'Seen on narrow mobile widths.',
    expected: 'Single line CTA with margin.',
    actual: 'Wraps onto two lines.',
    nextSteps: 'Add flex-wrap and gap-2.'
  }
};

const assets: CaptureAsset[] = [
  {
    id: 'a1',
    sessionId: 's1',
    kind: 'image',
    name: 'Mobile S',
    mimeType: 'image/png',
    width: 750,
    height: 1624,
    blobKey: 'b1',
    annotations: [
      { id: 'c1', type: 'callout', x: 50, y: 50, number: 1, note: 'CTA clips right border', color: '#f43f5e', size: 16 }
    ],
    metadata: {
      url: 'https://example.com/checkout',
      title: 'Checkout',
      capturedAt: '2026-12-24T12:00:00Z',
      viewportWidth: 375,
      viewportHeight: 812,
      dpr: 2,
      userAgent: 'Safari/27.3',
      presetName: 'Mobile S',
      mode: 'matrix'
    },
    createdAt: 1000
  },
  {
    id: 'a2',
    sessionId: 's1',
    kind: 'video',
    name: 'Recording (12s)',
    mimeType: 'video/mp4',
    width: 1280,
    height: 720,
    durationSec: 12,
    blobKey: 'b2',
    annotations: [],
    videoNotes: [{ id: 'n1', timeSec: 4.5, category: 'defect', text: 'Jitter during resize' }],
    metadata: {
      url: 'https://example.com/checkout',
      title: 'Checkout',
      capturedAt: '2026-12-24T12:01:00Z',
      viewportWidth: 1280,
      viewportHeight: 720,
      dpr: 1,
      userAgent: 'Safari/27.3',
      mode: 'recording'
    },
    createdAt: 2000
  }
];

describe('report formatter', () => {
  it('generates GitHub Defect Report with callout steps, evidence table, and video notes', () => {
    const md = generateReportMarkdown(session, assets, { a1: 'mobile.png', a2: 'flow.mp4' });
    expect(md).toContain('## [Defect] Button overlaps subtotal');
    expect(md).toContain('**Severity:** HIGH');
    expect(md).toContain('1. [Mobile S] CTA clips right border');
    expect(md).toContain('`mobile.png`');
    expect(md).toContain('`00:04.5` [defect]');
    expect(md).toContain('<details>');
  });

  it('generates Jira wiki markup in Guidance mode', () => {
    const guidance: CaptureSession = {
      ...session,
      report: { ...session.report, mode: 'guidance', formatTarget: 'jira', feedbackType: 'responsive' }
    };
    const md = generateReportMarkdown(guidance, assets, { a1: 'mobile.png', a2: 'flow.mp4' });
    expect(md).toContain('h2. [Guidance] Button overlaps subtotal');
    expect(md).toContain('||#||Capture||Type||Viewport||File||');
    expect(md).toContain('{panel:title=Environment Details}');
    expect(md).toContain('Recommended Next Steps');
  });

  it('generates Slack mrkdwn format', () => {
    const slack: CaptureSession = {
      ...session,
      report: { ...session.report, formatTarget: 'slack' }
    };
    const md = generateReportMarkdown(slack, assets, { a1: 'mobile.png', a2: 'flow.mp4' });
    expect(md).toContain('*[Defect] Button overlaps subtotal*');
    expect(md).toContain('• 1. Mobile S');
  });

  it('includes project description, folder label, and tags when present', () => {
    const withProjectMeta: CaptureSession = {
      ...session,
      description: 'Regression pass before Q4 launch',
      folders: [{ id: 'f1', name: 'Checkout', createdAt: 1000 }]
    };
    const taggedAssets: CaptureAsset[] = [
      { ...assets[0], folderId: 'f1', tags: ['mobile', 'a11y'] },
      assets[1]
    ];
    const md = generateReportMarkdown(withProjectMeta, taggedAssets, {
      a1: 'Checkout/mobile.png',
      a2: 'flow.mp4'
    });
    expect(md).toContain('**Project:** Checkout Review — Regression pass before Q4 launch');
    expect(md).toContain('**Tags:** `#a11y` `#mobile`');
    expect(md).toContain('[Checkout] Mobile S');
    expect(md).toContain('`Checkout/mobile.png`');
  });
});
