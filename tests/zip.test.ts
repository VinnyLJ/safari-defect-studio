import { describe, expect, it } from 'vitest';
import { crc32, createZipBytes } from '../src/shared/zip';

function parseZipEntries(bytes: Uint8Array): Array<{ name: string; content: Uint8Array; crc: number }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const entries: Array<{ name: string; content: Uint8Array; crc: number }> = [];
  let pos = 0;

  while (pos + 4 <= bytes.length) {
    const sig = view.getUint32(pos, true);
    if (sig !== 0x04034b50) break;
    const crcVal = view.getUint32(pos + 14, true);
    const size = view.getUint32(pos + 18, true);
    const nameLen = view.getUint16(pos + 26, true);
    const extraLen = view.getUint16(pos + 28, true);
    const name = decoder.decode(bytes.subarray(pos + 30, pos + 30 + nameLen));
    const dataStart = pos + 30 + nameLen + extraLen;
    const content = bytes.subarray(dataStart, dataStart + size);
    entries.push({ name, content, crc: crcVal });
    pos = dataStart + size;
  }
  return entries;
}

describe('zip archive builder', () => {
  it('computes standard IEEE CRC-32 checksum', () => {
    const bytes = new TextEncoder().encode('123456789');
    expect(crc32(bytes)).toBe(0xcbf43926);
  });

  it('produces valid ZIP local headers, central directory, and EOCD', () => {
    const enc = new TextEncoder();
    const zip = createZipBytes([
      { name: 'REPORT.md', data: enc.encode('# Defect Report\nHello world') },
      { name: 'shots/mobile—375x812.png', data: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]) }
    ]);

    const parsed = parseZipEntries(zip);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].name).toBe('REPORT.md');
    expect(new TextDecoder().decode(parsed[0].content)).toBe('# Defect Report\nHello world');
    expect(parsed[0].crc).toBe(crc32(parsed[0].content));
    expect(parsed[1].name).toBe('shots/mobile—375x812.png');
    expect(parsed[1].content[0]).toBe(137);

    // EOCD signature must appear at tail - 22
    const eocdView = new DataView(zip.buffer, zip.byteOffset + zip.byteLength - 22, 22);
    expect(eocdView.getUint32(0, true)).toBe(0x06054b50);
    expect(eocdView.getUint16(8, true)).toBe(2);
    expect(eocdView.getUint16(10, true)).toBe(2);
  });

  it('preserves nested export folder paths cleanly', () => {
    const enc = new TextEncoder();
    const zip = createZipBytes([
      { name: '/Sitemap-QA/home-desktop.png', data: new Uint8Array([1, 2, 3, 4]) },
      { name: 'Checkout\\02-mobile.png', data: enc.encode('pngdata') }
    ]);
    const parsed = parseZipEntries(zip);
    expect(parsed.map((p) => p.name)).toEqual([
      'Sitemap-QA/home-desktop.png',
      'Checkout/02-mobile.png'
    ]);
  });
});
