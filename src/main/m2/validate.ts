import { EDUCATION_SCHEMA_VERSION, type EducationSnapshot } from '../../shared/m2Types';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function requireArray(data: Record<string, unknown>, key: string): unknown[] {
  const v = data[key];
  if (!Array.isArray(v)) throw new Error(`저장 데이터 검증 실패: ${key}`);
  return v;
}

/** 저장된 스냅샷을 검증한다. 실패하면 호출자가 기존 파일을 덮어쓰지 않는다. */
export function validateSnapshot(raw: unknown): EducationSnapshot {
  if (!isObj(raw)) throw new Error('저장 데이터 검증 실패: 객체가 아닙니다.');
  if (raw.schemaVersion !== EDUCATION_SCHEMA_VERSION) {
    throw new Error(`지원하지 않는 스키마 버전입니다: ${String(raw.schemaVersion)}`);
  }
  for (const key of [
    'organizations',
    'users',
    'institutions',
    'courses',
    'topics',
    'topicRevisions',
    'recognitions',
    'assignments',
    'records',
    'learningSupport',
    'audit',
  ]) {
    requireArray(raw, key);
  }
  const courses = raw.courses as Array<Record<string, unknown>>;
  const seen = new Set<string>();
  for (const c of courses) {
    const key = `${String(c.institutionId)}|${String(c.externalCourseId)}|${String(c.educationYear)}`;
    if (seen.has(key)) throw new Error('저장 데이터 검증 실패: 기관 과정 ID와 교육연도가 중복됩니다.');
    seen.add(key);
  }
  for (const inst of raw.institutions as Array<Record<string, unknown>>) {
    if (inst.liveAutomationEnabled !== false) {
      throw new Error('저장 데이터 검증 실패: 실제 기관 자동화는 비활성화되어야 합니다.');
    }
  }
  for (const r of raw.records as Array<Record<string, unknown>>) {
    const p = r.progressPercent;
    if (p !== null && (typeof p !== 'number' || p < 0 || p > 100)) {
      throw new Error('저장 데이터 검증 실패: 진도율');
    }
  }
  return raw as unknown as EducationSnapshot;
}

export function emptyCertificate(): import('../../shared/m2Types').CertificateRecord {
  return {
    status: 'not_registered',
    fileName: null,
    registeredAt: null,
    verifiedAt: null,
    submittedAt: null,
    rejectedAt: null,
    rejectionReason: null,
    source: null,
    checkedAt: null,
  };
}
