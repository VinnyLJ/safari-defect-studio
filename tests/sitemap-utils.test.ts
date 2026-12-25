import { describe, expect, it } from 'vitest';
import {
  buildSitemapTree,
  isSafeNavigationUrl,
  normalizeCrawlUrl,
  parseRobotsTxtSitemaps,
  parseSitemapXml
} from '../src/shared/sitemap-utils';
import type { SitemapNode } from '../src/shared/types';

describe('sitemap utilities', () => {
  it('normalizes URLs and strips hashes and trailing slashes', () => {
    expect(normalizeCrawlUrl('/pricing/#faq', 'https://example.com/about/')).toBe(
      'https://example.com/pricing'
    );
    expect(normalizeCrawlUrl('mailto:test@example.com')).toBeNull();
    expect(normalizeCrawlUrl('javascript:void(0)')).toBeNull();
  });

  it('blocks destructive, binary, and excluded URLs for safe read-only crawling', () => {
    expect(isSafeNavigationUrl('https://example.com/docs/getting-started')).toBe(true);
    expect(isSafeNavigationUrl('https://example.com/logout')).toBe(false);
    expect(isSafeNavigationUrl('https://example.com/account/delete')).toBe(false);
    expect(isSafeNavigationUrl('https://example.com/assets/brochure.pdf')).toBe(false);
    expect(isSafeNavigationUrl('https://example.com/admin/users', ['/admin'])).toBe(false);
  });

  it('parses sitemap.xml urlset, sitemapindex, and robots.txt', () => {
    const xml = `<?xml version="1.0"?>
      <urlset>
        <url><loc>https://example.com/</loc></url>
        <url><loc>https://example.com/pricing?tier=pro</loc></url>
        <url><loc>https://other.com/ignored</loc></url>
      </urlset>`;
    const parsed = parseSitemapXml(xml, 'https://example.com');
    expect(parsed.urls).toEqual(['https://example.com/', 'https://example.com/pricing?tier=pro']);

    const indexXml = `<sitemapindex><sitemap><loc>https://example.com/blog-sitemap.xml</loc></sitemap></sitemapindex>`;
    expect(parseSitemapXml(indexXml, 'https://example.com').nestedSitemaps).toEqual([
      'https://example.com/blog-sitemap.xml'
    ]);

    const robots = `User-agent: *\nDisallow: /private\nSitemap: https://example.com/sitemap.xml\n`;
    expect(parseRobotsTxtSitemaps(robots)).toEqual(['https://example.com/sitemap.xml']);
  });

  it('builds hierarchical tree with rolled-up status, screenshots, and findings', () => {
    const nodes: SitemapNode[] = [
      {
        id: 'n1',
        url: 'https://example.com/',
        normalizedUrl: 'https://example.com/',
        depth: 0,
        source: 'seed',
        status: 'ok',
        findings: [],
        assetIds: ['a1']
      },
      {
        id: 'n2',
        url: 'https://example.com/docs/intro',
        normalizedUrl: 'https://example.com/docs/intro',
        depth: 1,
        source: 'link',
        status: 'error',
        findings: [{ level: 'error', code: 'HTTP_404', message: 'Not found' }],
        assetIds: ['a2', 'a3']
      }
    ];

    const roots = buildSitemapTree(nodes);
    expect(roots).toHaveLength(1);
    expect(roots[0].totalAssets).toBe(3);
    expect(roots[0].errorCount).toBe(1);
    expect(roots[0].rolledUpStatus).toBe('error');
    expect(roots[0].children[0].label).toBe('docs');
    expect(roots[0].children[0].children[0].label).toBe('intro');
  });
});
