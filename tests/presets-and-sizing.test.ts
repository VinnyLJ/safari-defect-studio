import { describe, expect, it } from 'vitest';
import { computeAdjustedWindowSize, computeExportDimensions } from '../src/shared/presets';

describe('viewport chrome compensation and export sizing', () => {
  it('adds Safari window chrome delta so inner viewport matches target size', () => {
    const res = computeAdjustedWindowSize(1440, 900, 1280, 860, 1280, 800, 2560, 1440);
    expect(res).toEqual({ width: 1440, height: 960, clampedByScreen: false });
  });

  it('flags clampedByScreen when preset exceeds available display bounds', () => {
    const res = computeAdjustedWindowSize(1920, 1080, 1280, 860, 1280, 800, 1512, 982);
    expect(res.width).toBe(1512);
    expect(res.height).toBe(982);
    expect(res.clampedByScreen).toBe(true);
  });

  it('scales Retina images down to 1x logical or maxWidth preset', () => {
    expect(computeExportDimensions(2880, 1800, 2, { id: '1x', name: '1x', scale: 1, format: 'png' })).toEqual({
      width: 1440,
      height: 900
    });
    expect(computeExportDimensions(2880, 1800, 2, { id: 'jira', name: 'Jira', maxWidth: 1280, format: 'png' })).toEqual({
      width: 1280,
      height: 800
    });
    // Does not upscale smaller images
    expect(computeExportDimensions(600, 400, 2, { id: 'jira', name: 'Jira', maxWidth: 1280, format: 'png' })).toEqual({
      width: 600,
      height: 400
    });
  });
});
