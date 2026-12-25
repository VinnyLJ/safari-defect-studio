import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const DIST = path.resolve('dist');

describe('dist build output', () => {
  it('emits a valid MV3 manifest with all referenced files present', () => {
    const manifestPath = path.join(DIST, 'manifest.json');
    expect(fs.existsSync(manifestPath)).toBe(true);

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    expect(manifest.manifest_version).toBe(3);
    expect(fs.existsSync(path.join(DIST, manifest.background.service_worker))).toBe(true);
    expect(fs.existsSync(path.join(DIST, manifest.action.default_popup))).toBe(true);
    expect(fs.existsSync(path.join(DIST, 'studio.html'))).toBe(true);

    for (const iconPath of Object.values(manifest.icons as Record<string, string>)) {
      expect(fs.existsSync(path.join(DIST, iconPath))).toBe(true);
    }

    for (const cs of ['meta-probe.js', 'region-picker.js', 'scroll-capture.js', 'live-annotator.js']) {
      const full = path.join(DIST, 'content', cs);
      expect(fs.existsSync(full)).toBe(true);
      expect(fs.statSync(full).size).toBeGreaterThan(100);
    }

    // Ensure HTML pages use valid ./assets/ references that exist in dist/
    for (const page of ['popup.html', 'studio.html']) {
      const html = fs.readFileSync(path.join(DIST, page), 'utf8');
      expect(html).not.toContain('../assets/');
      const refs = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((m) => m[1]);
      expect(refs.length).toBeGreaterThanOrEqual(2);
      for (const ref of refs) {
        expect(fs.existsSync(path.join(DIST, ref))).toBe(true);
      }
    }

    // Ensure content/ has no stray copied manifest or icons
    expect(fs.existsSync(path.join(DIST, 'content', 'manifest.json'))).toBe(false);
  });
});
