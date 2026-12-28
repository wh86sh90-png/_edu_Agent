export interface CertificateFile {
  fileName: string;
  courseId: string;
  userId: string;
  bytes: number;
  sha256: string;
  previousFiles: number;
  previousFilesUnchanged: boolean;
}
export function snapshotDownloads(dir: string): Record<string, string>;
export function verifyNewCertificate(dir: string, previous: Record<string, string>): CertificateFile | null;
export function assertCertificatePreserved(dir: string, previous: Record<string, string>, certificate: CertificateFile | null | undefined): void;
