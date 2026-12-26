import { describe, expect, it } from 'vitest';
import { makeBarChartPngDataUrl } from '../../src/main/lab/syntheticImage';

describe('가상 막대 차트 PNG', () => {
  it('유효한 PNG 시그니처와 IHDR(96x64)을 가진다', () => {
    const url = makeBarChartPngDataUrl();
    expect(url.startsWith('data:image/png;base64,')).toBe(true);
    const buf = Buffer.from(url.split(',')[1] as string, 'base64');
    expect([...buf.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(buf.readUInt32BE(16)).toBe(96);
    expect(buf.readUInt32BE(20)).toBe(64);
    expect(buf.subarray(buf.length - 8, buf.length - 4).toString('ascii')).toBe('IEND');
  });
});
