import { describe, expect, it } from 'vitest';
import {
  buildCaptureFilename,
  cleanUrl,
  deduplicateFilename,
  previewFilename,
  sanitizeSegment
} from '../src/shared/filename';
import { DEFAULT_FILENAME_CONFIG } from '../src/shared/presets';

const sampleAsset = {
  name: 'Desktop Shot',
  width: 2880,
  height: 1800,
  createdAt: Date.parse('2026-12-24T15:04:05Z'),
  metadata: {
    url: 'https://shop.example.com/checkout/step-2?token=secret&ref=abc#pay',
    title: 'Checkout: Pay Now / Confirm!',
    capturedAt: '2026-12-24T15:04:05Z',
    viewportWidth: 1440,
    viewportHeight: 900,
    dpr: 2,
    userAgent: 'Safari',
    presetName: 'Desktop',
    mode: 'matrix' as const
  }
};

describe('filename generation and sanitization', () => {
  it('strips query params and hashes safely', () => {
    expect(cleanUrl('https://a.com/x?token=1#top', true)).toBe('https://a.com/x');
    expect(cleanUrl('https://a.com/x?token=1#top', false)).toBe('https://a.com/x?token=1#top');
  });

  it('sanitizes filesystem-unsafe characters', () => {
    expect(sanitizeSegment('Hello / World: "Test"?*', '-')).toBe('Hello-World-Test');
  });

  it('builds checkbox-mode filename with host, title, preset, and size', () => {
    const name = buildCaptureFilename(sampleAsset, { name: 'QA Run' }, DEFAULT_FILENAME_CONFIG, 'png');
    expect(name).toBe('shop.example.com-Checkout-Pay-Now-Confirm-Desktop-1440x900.png');
    expect(name).not.toContain('secret');
  });

  it('supports custom token pattern including {url}, {session}, {index}, {date}', () => {
    const name = buildCaptureFilename(
      sampleAsset,
      { name: 'Sprint 42' },
      {
        ...DEFAULT_FILENAME_CONFIG,
        useCustomPattern: true,
        customPattern: '{index}_{session}_{host}_{preset}_{size}_{date}',
        separator: '_'
      },
      'png',
      { index: 3 }
    );
    expect(name).toBe('03_Sprint_42_shop.example.com_Desktop_1440x900_2026-12-24.png');
  });

  it('falls back gracefully when URL and title are missing', () => {
    const emptyAsset = {
      ...sampleAsset,
      name: '',
      metadata: { ...sampleAsset.metadata, url: '', title: '', presetName: undefined, viewportWidth: 0, viewportHeight: 0 }
    };
    const name = buildCaptureFilename(
      { ...emptyAsset, width: 0, height: 0 },
      null,
      DEFAULT_FILENAME_CONFIG,
      '.PNG'
    );
    expect(name).toBe('capture.png');
  });

  it('clamps overly long filenames safely', () => {
    const longTitle = 'VeryLongTitle'.repeat(30);
    const name = buildCaptureFilename(
      { ...sampleAsset, metadata: { ...sampleAsset.metadata, title: longTitle } },
      null,
      { ...DEFAULT_FILENAME_CONFIG, maxBaseLength: 60 },
      'png'
    );
    expect(name.length).toBeLessThanOrEqual(64);
    expect(name.endsWith('.png')).toBe(true);
  });

  it('deduplicates colliding names case-insensitively', () => {
    const used = new Set<string>();
    expect(deduplicateFilename('shot.png', used)).toBe('shot.png');
    expect(deduplicateFilename('Shot.png', used)).toBe('Shot-2.png');
    expect(deduplicateFilename('shot.png', used)).toBe('shot-3.png');
  });

  it('produces a readable preview filename', () => {
    expect(previewFilename(DEFAULT_FILENAME_CONFIG)).toMatch(/\.png$/);
  });
});
