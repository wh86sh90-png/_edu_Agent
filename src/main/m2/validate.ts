import {
  DEFAULT_HOURS_AGGREGATION,
  EDUCATION_SCHEMA_VERSION,
  type ApplicationStatus,
  type CertificateRecord,
  type CertificateStatus,
  type CompletionStatus,
  type CourseResult,
  type BrowserLookupRecord,
  type EducationSnapshot,
  type InfoSource,
  type PersonalTrainingRecord,
  type TopicSubmission,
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

export function emptyTopicSubmission(): TopicSubmission {
  return { status: 'not_submitted', evidenceCourseId: null, submittedAt: null };
}

function recognizedCourseIds(raw: Record<string, unknown>, topicId: string): Set<string> {
  const ids = new Set<string>();
  if (!Array.isArray(raw.recognitions)) return ids;
  for (const item of raw.recognitions) {
    if (!isObj(item) || item.active === false) continue;
    if (item.topicId === topicId && typeof item.courseId === 'string') ids.add(item.courseId);
  }
  return ids;
}

function courseHoursOf(raw: Record<string, unknown>, courseId: string): number | null {
  if (!Array.isArray(raw.courses)) return null;
  const course = raw.courses.find((item) => isObj(item) && item.id === courseId);
  if (!isObj(course) || typeof course.hours !== 'number') return null;
  return course.hours;
}

function topicHoursOf(raw: Record<string, unknown>, topicId: string): number | null {
  if (!Array.isArray(raw.topics)) return null;
  const topic = raw.topics.find((item) => isObj(item) && item.id === topicId);
  if (!isObj(topic) || typeof topic.requiredHours !== 'number') return null;
  return topic.requiredHours;
}

/** 스키마 2 이전 제출은 선택 과정 이수증에 묶여 있었다. 충족한 인정 과정의 제출만 주제 제출로 옮긴다. */
function backfillTopicSubmission(raw: Record<string, unknown>, record: Record<string, unknown>, results: CourseResult[]): TopicSubmission {
  const topicId = String(record.topicId);
  const userId = String(record.userId);
  const required = topicHoursOf(raw, topicId);
  const recognized = recognizedCourseIds(raw, topicId);
  let chosen: { courseId: string; submittedAt: string } | null = null;
  for (const result of results) {
    if (result.userId !== userId || result.certificate.status !== 'submitted' || !result.certificate.submittedAt) continue;
    if (!recognized.has(result.courseId)) continue;
    const hours = courseHoursOf(raw, result.courseId);
    if (required === null || hours === null || hours < required) continue;
    if (!chosen || result.certificate.submittedAt < chosen.submittedAt) {
      chosen = { courseId: result.courseId, submittedAt: result.certificate.submittedAt };
    }
  }
  if (!chosen) return emptyTopicSubmission();
  return { status: 'submitted', evidenceCourseId: chosen.courseId, submittedAt: chosen.submittedAt };
}

function migrateSchema2(raw: Record<string, unknown>): Record<string, unknown> {
  const results = Array.isArray(raw.courseResults) ? (raw.courseResults as CourseResult[]) : [];
  const records = Array.isArray(raw.records) ? raw.records : [];
  const nextRecords = records.map((item) => {
    if (!isObj(item)) throw new Error('저장 데이터 검증 실패: records');
    const existing = isObj(item.topicSubmission) ? item.topicSubmission : null;
    const topicSubmission = existing?.status === 'submitted'
      && typeof existing.evidenceCourseId === 'string'
      && typeof existing.submittedAt === 'string'
      ? {
          status: 'submitted' as const,
          evidenceCourseId: existing.evidenceCourseId,
          submittedAt: existing.submittedAt,
        }
      : backfillTopicSubmission(raw, item, results);
    return { ...item, topicSubmission };
  });
  return {
    ...raw,
    schemaVersion: EDUCATION_SCHEMA_VERSION,
    records: nextRecords,
    fulfillmentSettings: {
      // 합산은 확장 지점이다. 마이그레이션과 기본값은 단일 인정 과정을 유지한다.
      hoursAggregation: DEFAULT_HOURS_AGGREGATION,
    },
    browserLookups: Array.isArray(raw.browserLookups) ? raw.browserLookups : [],
  };
}

/** 스키마 1 기록을 과정별 실적으로 옮긴다. 기존 이수·이수증은 해당 과정에 남긴다. */
export function migrateSnapshot(raw: unknown): unknown {
  let current = raw;
  if (isObj(current) && current.schemaVersion === 1) current = migrateSchema1(current);
  if (isObj(current) && current.schemaVersion === 2) current = migrateSchema2(current);
  return current;
}

function migrateSchema1(raw: Record<string, unknown>): Record<string, unknown> {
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
      topicSubmission: emptyTopicSubmission(),
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date(0).toISOString(),
    });
  }
  return { ...raw, schemaVersion: 2, records: nextRecords, courseResults };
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
  if (!isObj(raw.fulfillmentSettings)) throw new Error('저장 데이터 검증 실패: 충족 규칙');
  oneOf(raw.fulfillmentSettings.hoursAggregation, ['single_recognized_course'] as const, '교육시간 충족 방식');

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
    if (!isObj(record.topicSubmission)) throw new Error('저장 데이터 검증 실패: 주제 제출');
    const submission = oneOf(record.topicSubmission.status, ['not_submitted', 'submitted'] as const, '주제 제출 상태');
    if (submission === 'submitted') {
      if (typeof record.topicSubmission.evidenceCourseId !== 'string' || !courseIds.has(record.topicSubmission.evidenceCourseId)) {
        throw new Error('저장 데이터 검증 실패: 제출 근거 과정');
      }
      if (typeof record.topicSubmission.submittedAt !== 'string') throw new Error('저장 데이터 검증 실패: 제출 시각');
    } else if (record.topicSubmission.evidenceCourseId !== null || record.topicSubmission.submittedAt !== null) {
      throw new Error('저장 데이터 검증 실패: 미제출 주제');
    }
  }

  const resultKeys = new Set<string>();
  for (const row of raw.courseResults as Array<Record<string, unknown>>) {
    checkCourseResult(row);
    if (!userIds.has(String(row.userId)) || !courseIds.has(String(row.courseId))) throw new Error('저장 데이터 검증 실패: 과정 실적 참조');
    const key = `${String(row.userId)}|${String(row.courseId)}`;
    if (resultKeys.has(key)) throw new Error('저장 데이터 검증 실패: 과정 실적 중복');
    resultKeys.add(key);
  }

  const browserLookups = checkBrowserLookups(raw.browserLookups, userIds, institutionIds, courseIds);
  return { ...(raw as unknown as EducationSnapshot), browserLookups };
}

function checkBrowserLookups(
  value: unknown,
  userIds: Set<string>,
  institutionIds: Set<string>,
  courseIds: Set<string>,
): BrowserLookupRecord[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('저장 데이터 검증 실패: 브라우저 조회');
  const ids = new Set<string>();
  return value.map((item) => {
    if (!isObj(item)) throw new Error('저장 데이터 검증 실패: 브라우저 조회');
    const id = text(item.id, '브라우저 조회 ID');
    if (ids.has(id)) throw new Error('저장 데이터 검증 실패: 브라우저 조회 ID 중복');
    ids.add(id);
    const userId = text(item.userId, '브라우저 조회 사용자');
    const institutionId = text(item.institutionId, '브라우저 조회 기관');
    if (!userIds.has(userId) || !institutionIds.has(institutionId)) throw new Error('저장 데이터 검증 실패: 브라우저 조회 참조');
    const kind = oneOf(item.kind, ['login', 'search', 'my_room'] as const, '브라우저 조회 종류');
    const status = oneOf(item.status, ['success', 'failed'] as const, '브라우저 조회 상태');
    if (item.source !== 'mock') throw new Error('저장 데이터 검증 실패: 브라우저 조회 출처');
    const checkedAt = text(item.checkedAt, '브라우저 조회 시각');
    const failureReason = item.failureReason === null || item.failureReason === undefined ? null : text(item.failureReason, '브라우저 조회 실패 사유');
    if (status === 'failed' && !failureReason) throw new Error('저장 데이터 검증 실패: 실패한 조회 사유');
    if (status === 'success' && failureReason) throw new Error('저장 데이터 검증 실패: 성공 조회 실패 사유');
    const query = item.query === null || item.query === undefined ? null : text(item.query, '브라우저 조회어');
    const courses = checkLookupCourses(item.courses, courseIds, status);
    const myRoom = checkLookupRoom(item.myRoom, courseIds, status);
    if (status === 'failed' && (courses.length > 0 || myRoom.length > 0)) {
      throw new Error('저장 데이터 검증 실패: 실패 조회를 정상 결과로 저장할 수 없습니다.');
    }
    return { id, userId, institutionId, kind, status, source: 'mock', checkedAt, failureReason, query, courses, myRoom };
  });
}

function checkLookupCourses(value: unknown, courseIds: Set<string>, status: 'success' | 'failed'): BrowserLookupRecord['courses'] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('저장 데이터 검증 실패: 브라우저 검색 결과');
  if (status === 'failed') return [];
  return value.map((item) => {
    if (!isObj(item)) throw new Error('저장 데이터 검증 실패: 브라우저 검색 결과');
    const linked = item.linkedCourseId === null || item.linkedCourseId === undefined ? null : text(item.linkedCourseId, '연결 과정');
    if (linked && !courseIds.has(linked)) throw new Error('저장 데이터 검증 실패: 연결 과정 참조');
    return {
      externalCourseId: text(item.externalCourseId, '검색 과정 ID'),
      title: text(item.title, '검색 과정명'),
      educationYear: yearOf(item.educationYear, '검색 교육연도'),
      hours: typeof item.hours === 'number' && item.hours > 0 ? item.hours : (() => { throw new Error('저장 데이터 검증 실패: 검색 교육시간'); })(),
      linkedCourseId: linked,
    };
  });
}

function checkLookupRoom(value: unknown, courseIds: Set<string>, status: 'success' | 'failed'): BrowserLookupRecord['myRoom'] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('저장 데이터 검증 실패: 브라우저 학습방 결과');
  if (status === 'failed') return [];
  return value.map((item) => {
    if (!isObj(item)) throw new Error('저장 데이터 검증 실패: 브라우저 학습방 결과');
    const linked = item.linkedCourseId === null || item.linkedCourseId === undefined ? null : text(item.linkedCourseId, '연결 과정');
    if (linked && !courseIds.has(linked)) throw new Error('저장 데이터 검증 실패: 연결 과정 참조');
    const progress = item.progressPercent;
    if (progress !== null && (typeof progress !== 'number' || progress < 0 || progress > 100)) {
      throw new Error('저장 데이터 검증 실패: 학습방 진도');
    }
    if (typeof item.completed !== 'boolean') throw new Error('저장 데이터 검증 실패: 학습방 이수');
    const educationYear = item.educationYear === undefined || item.educationYear === null
      ? null
      : yearOf(item.educationYear, '학습방 교육연도');
    return {
      externalCourseId: text(item.externalCourseId, '학습방 과정 ID'),
      title: text(item.title, '학습방 과정명'),
      progressPercent: progress === null ? null : progress,
      completed: item.completed,
      educationYear,
      linkedCourseId: linked,
    };
  });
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
