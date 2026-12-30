import {
  EDUCATION_SCHEMA_VERSION,
  type ApplicationStatus,
  type CertificateRecord,
  type CertificateStatus,
  type CompletionStatus,
  type CourseResult,
  type EducationSnapshot,
  type InfoSource,
  type PersonalTrainingRecord,
} from '../../shared/m2Types';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const APPLICATION: ApplicationStatus[] = ['not_applied', 'pending', 'applied'];
const COMPLETION: CompletionStatus[] = ['not_completed', 'completed'];
const CERTIFICATE: CertificateStatus[] = ['not_registered', 'registered', 'verified', 'submitted', 'rejected'];
const SOURCES: InfoSource[] = ['mock', 'official_lookup', 'user_manual'];

function requireArray(data: Record<string, unknown>, key: string): unknown[] {
  const v = data[key];
  if (!Array.isArray(v)) throw new Error(`저장 데이터 검증 실패: ${key}`);
  return v;
}

function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`저장 데이터 검증 실패: ${label}`);
  return value;
}

function yearOf(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 2000 || value > 2100) {
    throw new Error(`저장 데이터 검증 실패: ${label}`);
  }
  return value;
}

function positiveHours(value: unknown, label: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error(`저장 데이터 검증 실패: ${label}`);
}

export function assertYmd(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`저장 데이터 검증 실패: ${label}`);
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    throw new Error(`저장 데이터 검증 실패: ${label}`);
  }
  return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) throw new Error(`저장 데이터 검증 실패: ${label}`);
  return value as T;
}

function checkCertificate(cert: unknown, completion: CompletionStatus): void {
  if (!isObj(cert)) throw new Error('저장 데이터 검증 실패: 이수증');
  const status = oneOf(cert.status, CERTIFICATE, '이수증 상태');
  if (status !== 'not_registered' && completion !== 'completed') {
    throw new Error('저장 데이터 검증 실패: 이수 전에 이수증 상태를 둘 수 없습니다.');
  }
  if (status === 'submitted' && (typeof cert.submittedAt !== 'string' || typeof cert.verifiedAt !== 'string')) {
    throw new Error('저장 데이터 검증 실패: 제출된 이수증');
  }
  if (cert.source !== null && cert.source !== undefined) oneOf(cert.source, SOURCES, '이수증 출처');
}

function checkCourseResult(row: Record<string, unknown>): void {
  text(row.id, '과정 실적 ID');
  text(row.userId, '과정 실적 사용자');
  text(row.courseId, '과정 실적 과정');
  oneOf(row.applicationStatus, APPLICATION, '신청 상태');
  const completion = oneOf(row.completionStatus, COMPLETION, '이수 상태');
  const progress = row.progressPercent;
  if (progress !== null && (typeof progress !== 'number' || progress < 0 || progress > 100)) {
    throw new Error('저장 데이터 검증 실패: 진도율');
  }
  if (completion === 'completed' && typeof row.completedAt !== 'string') throw new Error('저장 데이터 검증 실패: 이수 시각');
  if (completion !== 'completed' && row.completedAt !== null) throw new Error('저장 데이터 검증 실패: 미이수 시각');
  checkCertificate(row.certificate, completion);
}

/** 스키마 1 기록을 과정별 실적으로 옮긴다. 기존 이수·이수증은 해당 과정에 남긴다. */
export function migrateSnapshot(raw: unknown): unknown {
  if (!isObj(raw) || raw.schemaVersion !== 1) return raw;
  const records = Array.isArray(raw.records) ? raw.records : [];
  const courseResults: CourseResult[] = [];
  const nextRecords: PersonalTrainingRecord[] = [];
  for (const item of records) {
    if (!isObj(item)) throw new Error('저장 데이터 검증 실패: records');
    const courseId = typeof item.courseId === 'string' ? item.courseId : null;
    const completion = item.completionStatus === 'completed' ? 'completed' : 'not_completed';
    const cert = isObj(item.certificate) ? (item.certificate as unknown as CertificateRecord) : emptyCertificate();
    if (courseId) {
      const contradictory = cert.status !== 'not_registered' && completion !== 'completed';
      courseResults.push({
        id: `migrated-${String(item.id)}`,
        userId: String(item.userId),
        courseId,
        applicationStatus: APPLICATION.includes(item.applicationStatus as ApplicationStatus) ? (item.applicationStatus as ApplicationStatus) : 'not_applied',
        progressPercent: typeof item.progressPercent === 'number' ? item.progressPercent : null,
        completionStatus: completion,
        completedAt: completion === 'completed' && typeof item.completedAt === 'string' ? item.completedAt : null,
        certificate: contradictory ? emptyCertificate() : cert,
        progressSource: isObj(item.progressSource) ? (item.progressSource as unknown as CourseResult['progressSource']) : null,
        completionSource: isObj(item.completionSource) ? (item.completionSource as unknown as CourseResult['completionSource']) : null,
        applicationSource: isObj(item.applicationSource) ? (item.applicationSource as unknown as CourseResult['applicationSource']) : null,
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date(0).toISOString(),
      });
    }
    nextRecords.push({
      id: String(item.id),
      assignmentId: String(item.assignmentId),
      userId: String(item.userId),
      topicId: String(item.topicId),
      courseId,
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date(0).toISOString(),
    });
  }
  return { ...raw, schemaVersion: EDUCATION_SCHEMA_VERSION, records: nextRecords, courseResults };
}

/** 저장된 스냅샷을 검증한다. 실패하면 호출자가 기존 파일을 덮어쓰지 않는다. */
export function validateSnapshot(input: unknown): EducationSnapshot {
  const raw = migrateSnapshot(input);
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
    'courseResults',
    'learningSupport',
    'audit',
  ]) {
    requireArray(raw, key);
  }

  const orgIds = new Set((raw.organizations as Array<Record<string, unknown>>).map((o) => text(o.id, '조직 ID')));
  const userIds = new Set<string>();
  for (const user of raw.users as Array<Record<string, unknown>>) {
    const id = text(user.id, '사용자 ID');
    if (userIds.has(id)) throw new Error('저장 데이터 검증 실패: 사용자 ID 중복');
    userIds.add(id);
    if (!orgIds.has(String(user.organizationId))) throw new Error('저장 데이터 검증 실패: 사용자 소속');
    oneOf(user.role, ['central_admin', 'learner'] as const, '역할');
  }

  const institutionIds = new Set<string>();
  for (const inst of raw.institutions as Array<Record<string, unknown>>) {
    institutionIds.add(text(inst.id, '기관 ID'));
    if (inst.liveAutomationEnabled !== false) throw new Error('저장 데이터 검증 실패: 실제 기관 자동화는 비활성화되어야 합니다.');
  }

  const courseIds = new Set<string>();
  const courseYear = new Map<string, number>();
  const seen = new Set<string>();
  for (const c of raw.courses as Array<Record<string, unknown>>) {
    const id = text(c.id, '과정 ID');
    if (courseIds.has(id)) throw new Error('저장 데이터 검증 실패: 과정 ID 중복');
    courseIds.add(id);
    if (!institutionIds.has(String(c.institutionId))) throw new Error('저장 데이터 검증 실패: 과정 기관');
    const year = yearOf(c.educationYear, '과정 교육연도');
    courseYear.set(id, year);
    positiveHours(c.hours, '과정 교육시간');
    oneOf(c.source, SOURCES, '과정 출처');
    const key = `${String(c.institutionId)}|${String(c.externalCourseId)}|${String(c.educationYear)}`;
    if (seen.has(key)) throw new Error('저장 데이터 검증 실패: 기관 과정 ID와 교육연도가 중복됩니다.');
    seen.add(key);
  }

  const topicYear = new Map<string, number>();
  for (const topic of raw.topics as Array<Record<string, unknown>>) {
    const id = text(topic.id, '필수교육 ID');
    topicYear.set(id, yearOf(topic.educationYear, '필수교육 연도'));
    positiveHours(topic.requiredHours, '필수교육 시간');
    assertYmd(topic.completionDeadline, '이수기한');
    assertYmd(topic.certificateSubmissionDeadline, '제출기한');
    if (!Array.isArray(topic.targets) || topic.targets.length === 0) throw new Error('저장 데이터 검증 실패: 배정 대상');
  }

  for (const recognition of raw.recognitions as Array<Record<string, unknown>>) {
    const topicId = text(recognition.topicId, '인정 주제');
    const courseId = text(recognition.courseId, '인정 과정');
    if (!topicYear.has(topicId) || !courseIds.has(courseId)) throw new Error('저장 데이터 검증 실패: 인정 과정 참조');
    if (topicYear.get(topicId) !== courseYear.get(courseId)) throw new Error('저장 데이터 검증 실패: 인정 과정 교육연도');
  }

  const assignmentIds = new Set<string>();
  for (const assignment of raw.assignments as Array<Record<string, unknown>>) {
    const id = text(assignment.id, '배정 ID');
    assignmentIds.add(id);
    const topicId = text(assignment.topicId, '배정 주제');
    if (!topicYear.has(topicId) || !userIds.has(String(assignment.userId))) throw new Error('저장 데이터 검증 실패: 배정 참조');
    if (assignment.educationYear !== topicYear.get(topicId)) throw new Error('저장 데이터 검증 실패: 배정 교육연도');
  }

  for (const record of raw.records as Array<Record<string, unknown>>) {
    if (!assignmentIds.has(String(record.assignmentId))) throw new Error('저장 데이터 검증 실패: 현황 배정');
    if (record.courseId !== null && !courseIds.has(String(record.courseId))) throw new Error('저장 데이터 검증 실패: 선택 과정');
  }

  const resultKeys = new Set<string>();
  for (const row of raw.courseResults as Array<Record<string, unknown>>) {
    checkCourseResult(row);
    if (!userIds.has(String(row.userId)) || !courseIds.has(String(row.courseId))) throw new Error('저장 데이터 검증 실패: 과정 실적 참조');
    const key = `${String(row.userId)}|${String(row.courseId)}`;
    if (resultKeys.has(key)) throw new Error('저장 데이터 검증 실패: 과정 실적 중복');
    resultKeys.add(key);
  }

  return raw as unknown as EducationSnapshot;
}

export function emptyCertificate(): CertificateRecord {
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

export function emptyCourseResult(userId: string, courseId: string, at: string): CourseResult {
  return {
    id: `result-${userId}-${courseId}`,
    userId,
    courseId,
    applicationStatus: 'not_applied',
    progressPercent: null,
    completionStatus: 'not_completed',
    completedAt: null,
    certificate: emptyCertificate(),
    progressSource: null,
    completionSource: null,
    applicationSource: null,
    updatedAt: at,
  };
}
