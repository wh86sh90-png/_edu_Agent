/**
 * 외부 라이브러리 없이 만드는 최소 PDF(가상 이수증). 한글은 표준 글꼴로 표시되지 않으므로 본문은 ASCII 로 쓰고,
 * 사람이 읽을 정보는 PDF 정보 사전이 아닌 본문 텍스트에 넣는다.
 */
export function makeCertificatePdf(p: { userId: string; courseId: string; courseTitle: string }): Buffer {
  const safe = (s: string) => s.replace(/[^\x20-\x7e]/g, '?').replace(/[\\()]/g, (c) => `\\${c}`);
  const lines = ['MOCK LMS CERTIFICATE (VIRTUAL)', `User: ${safe(p.userId)}`, `Course: ${safe(p.courseId)}`, 'Status: COMPLETED', 'This document is synthetic test data.'];
  const content = `BT /F1 14 Tf 60 760 Td 20 TL ${lines.map((l) => `(${l}) Tj T*`).join(' ')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
