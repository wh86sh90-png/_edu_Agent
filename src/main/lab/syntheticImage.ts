import { crc32, deflateSync } from 'node:zlib';

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

/**
 * 가상 데이터 이미지: 흰 배경에 빨강(가장 높음)·초록·파랑 막대 3개. 외부 파일이나 실제 정보가 없다.
 * 이미지 분석(항목 5)의 기대 정답은 "빨강".
 */
export function makeBarChartPngDataUrl(): string {
  const w = 96;
  const h = 64;
  const bars = [
    { x0: 10, x1: 30, height: 52, rgb: [220, 30, 30] },
    { x0: 38, x1: 58, height: 34, rgb: [30, 160, 60] },
    { x0: 66, x1: 86, height: 18, rgb: [30, 70, 220] },
  ];
  const raw = Buffer.alloc((w * 3 + 1) * h, 255);
  for (let y = 0; y < h; y += 1) {
    raw[y * (w * 3 + 1)] = 0;
    for (const b of bars) {
      if (y < h - 4 - b.height || y >= h - 4) continue;
      for (let x = b.x0; x < b.x1; x += 1) {
        const o = y * (w * 3 + 1) + 1 + x * 3;
        raw[o] = b.rgb[0] as number;
        raw[o + 1] = b.rgb[1] as number;
        raw[o + 2] = b.rgb[2] as number;
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}
