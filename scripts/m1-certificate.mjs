import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const downloadDir = (dir) => join(dir, 'agent', 'downloads');

function fingerprint(path) {
  const st = lstatSync(path);
  if (st.isSymbolicLink()) return 'symlink';
  if (st.isDirectory()) return 'directory';
  if (!st.isFile()) return 'other';
  return sha256(readFileSync(path));
}

export function snapshotDownloads(dir) {
  const path = downloadDir(dir);
  if (!existsSync(path)) return {};
  return Object.fromEntries(readdirSync(path).map((name) => [name, fingerprint(join(path, name))]));
}

function validCertificate(text) {
  if (!text.startsWith('%PDF-') || !text.trimEnd().endsWith('%%EOF')) return false;
  const content = /stream\r?\n([\s\S]*?)\r?\nendstream/.exec(text)?.[1];
  if (!content) return false;
  for (const value of ['MOCK LMS CERTIFICATE (VIRTUAL)', 'User: EMP-0001', 'Course: C-104', 'Status: COMPLETED']) {
    if (!content.includes(`(${value}) Tj`)) return false;
  }
  const xref = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(text);
  return Boolean(xref && text.slice(Number(xref[1])).startsWith('xref'));
}

/** 기존 다운로드는 성공 근거로 사용하지 않으며, 삭제하거나 변경하지 않는다. */
export function verifyNewCertificate(dir, previous) {
  const path = downloadDir(dir);
  if (!existsSync(path)) return null;
  for (const name of readdirSync(path)) {
    if (Object.hasOwn(previous, name) || !/^\d+-certificate-C-104\.pdf$/.test(name)) continue;
    try {
      const file = join(path, name);
      const st = lstatSync(file);
      if (!st.isFile() || st.size === 0 || st.size > 5 * 1024 * 1024) continue;
      const data = readFileSync(file);
      if (!validCertificate(data.toString('latin1'))) continue;
      return {
        fileName: name,
        courseId: 'C-104',
        userId: 'EMP-0001',
        bytes: data.length,
        sha256: sha256(data),
        previousFiles: Object.keys(previous).length,
        previousFilesUnchanged: false,
      };
    } catch {
      /* 읽을 수 없는 파일은 성공 근거로 사용하지 않는다 */
    }
  }
  return null;
}

export function assertCertificatePreserved(dir, previous, certificate) {
  const path = downloadDir(dir);
  for (const [name, expected] of Object.entries(previous)) {
    let actual = null;
    try {
      actual = fingerprint(join(path, name));
    } catch {
      /* 삭제된 파일 */
    }
    if (actual !== expected) throw new Error(`시나리오 E: 기존 다운로드 파일이 유지되지 않았습니다: ${name}`);
  }
  if (!certificate) return;
  if (Object.hasOwn(previous, certificate.fileName)) throw new Error('시나리오 E: 기존 다운로드 파일은 신규 다운로드로 인정하지 않습니다.');
  let actual = null;
  try {
    actual = fingerprint(join(path, certificate.fileName));
  } catch {
    /* 삭제된 파일 */
  }
  if (actual !== certificate.sha256) throw new Error('시나리오 E: 검증한 이수증 PDF가 종료 후 유지되지 않았습니다.');
  certificate.previousFilesUnchanged = true;
}
