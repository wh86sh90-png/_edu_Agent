import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertCertificatePreserved, snapshotDownloads, verifyNewCertificate } from '../../scripts/m1-certificate.mjs';
import { makeCertificatePdf } from '../../src/mock-lms/pdf';

let dir = '';
const pdf = (courseId = 'C-104', userId = 'EMP-0001') => makeCertificatePdf({ userId, courseId, courseTitle: '정보보안 교육' });
const file = (name: string) => join(dir, 'agent', 'downloads', name);
const oldName = '1-certificate-C-104.pdf';
const newName = '2-certificate-C-104.pdf';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'm1-certificate-'));
  mkdirSync(join(dir, 'agent', 'downloads'), { recursive: true });
  writeFileSync(file(oldName), pdf());
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('시나리오 E 이수증 PDF 검증', () => {
  it('기존 PDF만 있으면 실패하고 신규 PDF는 내용과 해시를 기록한다', () => {
    const before = snapshotDownloads(dir);
    expect(verifyNewCertificate(dir, before)).toBeNull();
    writeFileSync(file(newName), pdf());
    const result = verifyNewCertificate(dir, before);
    expect(result).toMatchObject({
      fileName: newName,
      courseId: 'C-104',
      userId: 'EMP-0001',
      bytes: pdf().length,
      sha256: createHash('sha256').update(pdf()).digest('hex'),
      previousFiles: 1,
    });
    assertCertificatePreserved(dir, before, result);
    expect(result?.previousFilesUnchanged).toBe(true);
    expect(readFileSync(file(oldName))).toEqual(pdf());
  });

  it.each([
    ['다른 과정', pdf('C-102')],
    ['다른 사용자', pdf('C-104', 'EMP-0002')],
    ['미이수', Buffer.from(pdf().toString('latin1').replace('Status: COMPLETED', 'Status: INCOMPLETE'), 'latin1')],
    ['잘린 PDF', pdf().subarray(0, 400)],
    ['PDF가 아닌 파일', Buffer.from('<html>certificate</html>')],
    ['손상된 색인', Buffer.from(pdf().toString('latin1').replace(/startxref\n\d+/, 'startxref\n1'), 'latin1')],
    ['빈 파일', Buffer.alloc(0)],
  ])('%s 파일은 성공으로 판정하지 않는다', (_name, data) => {
    const before = snapshotDownloads(dir);
    writeFileSync(file(newName), data);
    expect(verifyNewCertificate(dir, before)).toBeNull();
  });

  it('다른 과정 이름의 파일과 심볼릭 링크는 인정하지 않는다', () => {
    const before = snapshotDownloads(dir);
    writeFileSync(file('3-certificate-C-102.pdf'), pdf());
    symlinkSync(file(oldName), file(newName));
    expect(verifyNewCertificate(dir, before)).toBeNull();
  });

  it('종료 후 기존 파일이나 신규 파일이 변경되거나 삭제되면 실패한다', () => {
    const before = snapshotDownloads(dir);
    writeFileSync(file(newName), pdf());
    const result = verifyNewCertificate(dir, before);
    writeFileSync(file(oldName), 'changed');
    expect(() => assertCertificatePreserved(dir, before, result)).toThrow(/기존 다운로드/);
    writeFileSync(file(oldName), pdf());
    writeFileSync(file(newName), 'changed');
    expect(() => assertCertificatePreserved(dir, before, result)).toThrow(/신규|검증한 이수증/);
    unlinkSync(file(newName));
    expect(() => assertCertificatePreserved(dir, before, result)).toThrow(/검증한 이수증/);
  });
});
