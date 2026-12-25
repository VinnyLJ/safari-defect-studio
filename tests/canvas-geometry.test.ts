import { describe, expect, it } from 'vitest';
import { DEFAULT_STAMP_CONFIG } from '../src/shared/presets';
import type { AnnotationItem, CaptureAsset } from '../src/shared/types';
import {
  buildStampLines,
  clampCropRect,
  computeStampLayout,
  HistoryStack,
  hitTestAnnotation,
  resolveEffectiveStamp,
  truncateMiddle
} from '../src/studio/canvas-geometry';

const baseAsset: CaptureAsset = {
  id: 'a1',
  sessionId: 's1',
  kind: 'image',
  name: 'Test',
  mimeType: 'image/png',
  width: 1440,
  height: 900,
  blobKey: 'b1',
  annotations: [],
  metadata: {
    url: 'https://example.com/page?secret=123',
    title: 'Example Page',
    capturedAt: '2026-12-24T12:00:00Z',
    viewportWidth: 1440,
    viewportHeight: 900,
    dpr: 2,
    userAgent: 'Safari',
    mode: 'visible'
  },
  createdAt: 1
};

describe('canvas geometry and stamp layout', () => {
  it('supports undo and redo history snapshots immutably', () => {
    const h = new HistoryStack<string[]>();
    h.push(['a']);
    h.push(['a', 'b']);
    expect(h.canUndo()).toBe(true);
    expect(h.undo(['a', 'b', 'c'])).toEqual(['a', 'b']);
    expect(h.redo(['a', 'b'])).toEqual(['a', 'b', 'c']);
    expect(h.canRedo()).toBe(false);
  });

  it('hit-tests callout pins and arrows accurately', () => {
    const pin: AnnotationItem = { id: '1', type: 'callout', x: 100, y: 100, number: 1, note: '', color: '#f00', size: 16 };
    expect(hitTestAnnotation(pin, { x: 105, y: 105 })).toBe(true);
    expect(hitTestAnnotation(pin, { x: 200, y: 200 })).toBe(false);

    const arrow: AnnotationItem = { id: '2', type: 'arrow', x1: 0, y1: 0, x2: 100, y2: 0, color: '#f00', strokeWidth: 4 };
    expect(hitTestAnnotation(arrow, { x: 50, y: 3 })).toBe(true);
    expect(hitTestAnnotation(arrow, { x: 50, y: 40 })).toBe(false);
  });

  it('clamps crop rectangle inside source image bounds', () => {
    expect(clampCropRect({ x: -10, y: 50, width: 500, height: 1000 }, 400, 300)).toEqual({
      x: 0,
      y: 50,
      width: 400,
      height: 250
    });
  });

  it('positions overlay stamp pill in all four corners without expanding canvas', () => {
    const tl = computeStampLayout(1000, 800, 2, { ...DEFAULT_STAMP_CONFIG, corner: 'top-left' }, 2);
    const br = computeStampLayout(1000, 800, 2, { ...DEFAULT_STAMP_CONFIG, corner: 'bottom-right' }, 2);
    expect(tl.canvasHeight).toBe(800);
    expect(tl.align).toBe('left');
    expect(tl.box.y).toBeLessThan(100);
    expect(br.align).toBe('right');
    expect(br.box.y).toBeGreaterThan(600);
  });

  it('expands canvas for outside-bar placement so zero image pixels are covered', () => {
    const topBar = computeStampLayout(1000, 800, 2, { ...DEFAULT_STAMP_CONFIG, placement: 'outside-bar', corner: 'top-left' }, 2);
    expect(topBar.extraTop).toBeGreaterThan(0);
    expect(topBar.extraBottom).toBe(0);
    expect(topBar.imageOffsetY).toBe(topBar.extraTop);
    expect(topBar.canvasHeight).toBe(800 + topBar.extraTop);

    const botBar = computeStampLayout(1000, 800, 2, { ...DEFAULT_STAMP_CONFIG, placement: 'outside-bar', corner: 'bottom-right' }, 2);
    expect(botBar.extraTop).toBe(0);
    expect(botBar.extraBottom).toBeGreaterThan(0);
    expect(botBar.box.y).toBe(800);
  });

  it('respects per-asset stamp overrides and strips query params', () => {
    const hidden = resolveEffectiveStamp(DEFAULT_STAMP_CONFIG, { enabled: false });
    expect(buildStampLines(baseAsset, hidden)).toEqual([]);

    const lines = buildStampLines(baseAsset, DEFAULT_STAMP_CONFIG);
    expect(lines[0]).toBe('Example Page');
    expect(lines[1]).toBe('https://example.com/page');
  });

  it('truncates long strings in the middle', () => {
    const out = truncateMiddle('https://very-long-subdomain.example.com/path/to/resource/item-12345', 32);
    expect(out.length).toBeLessThanOrEqual(32);
    expect(out).toContain('...');
  });
});
