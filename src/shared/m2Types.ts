/** M2-1 필수교육 관리 데이터 모델. 모든 계정·조직·과정은 가상 데이터만 사용한다. */

export const EDUCATION_SCHEMA_VERSION = 3;

/**
 * 필수교육 시간 충족 방식.
 * 현재 기본값은 단일 인정 과정이다. 여러 과정 시간 합산은 이후 관리자 설정으로만 켠다.
 */
export type HoursAggregationMode = 'single_recognized_course' | 'sum_recognized_courses';
export const DEFAULT_HOURS_AGGREGATION: HoursAggregationMode = 'single_recognized_course';

export type TopicSubmissionStatus = 'not_submitted' | 'submitted';

export type Role = 'central_admin' | 'learner';

/** 정보 출처. 모의 데이터, 기관 공식 조회, 사용자 수동 등록을 구분한다. */
export type InfoSource = 'mock' | 'official_lookup' | 'user_manual';

export interface SourceStamp {
  source: InfoSource;
  checkedAt: string;
}

export type ApplicationStatus = 'not_applied' | 'pending' | 'applied';
export type CompletionStatus = 'not_completed' | 'completed';
export type CertificateStatus = 'not_registered' | 'registered' | 'verified' | 'submitted' | 'rejected';
export type DeadlineState = 'upcoming' | 'due_today' | 'overdue' | 'completed_on_time' | 'completed_late';

export type AssignmentTarget =
  | { kind: 'all' }
  | { kind: 'organization'; organizationId: string }
  | { kind: 'job'; jobType: string }
  | { kind: 'user'; userId: string };

export interface OrganizationUnit {
  id: string;
  name: string;
  parentId: string | null;
}

export interface UserAccount {
  id: string;
  loginId: string;
  displayName: string;
  role: Role;
  organizationId: string;
  jobType: string;
  active: boolean;
  passwordSalt: string;
  passwordHash: string;
}

export type InstitutionFeature =
  | 'searchCourses'
  | 'getCourse'
  | 'getEnrollment'
  | 'apply'
  | 'getProgress'
  | 'getCompletion'
  | 'getCertificate';

export interface TrainingInstitution {
  id: string;
  name: string;
  platform: 'baeumnuri' | 'mock';
  adapterId: string;
  /** 참고용 주소. M2-1은 이 주소로 접속하지 않는다. */
  referenceUrl: string;
  enabled: boolean;
  /** 실제 기관 자동화. M2-1에서는 항상 false로 고정한다. */
  liveAutomationEnabled: false;
  capabilities: Record<InstitutionFeature, boolean>;
  reviewNote: string;
}

export interface TrainingCourse {
  id: string;
  institutionId: string;
  externalCourseId: string;
  educationYear: number;
  title: string;
  hours: number;
  source: InfoSource;
  checkedAt: string;
}

export interface MandatoryTopic {
  id: string;
  educationYear: number;
  title: string;
  description: string;
  requiredHours: number;
  /** YYYY-MM-DD, Asia/Seoul 달력 날짜 */
  completionDeadline: string;
  certificateSubmissionDeadline: string;
  targets: AssignmentTarget[];
  active: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface TopicRevision {
  topicId: string;
  revision: number;
  changedAt: string;
  changedBy: string;
  summary: string;
  snapshot: MandatoryTopic;
}

export interface TopicCourseRecognition {
  id: string;
  topicId: string;
  courseId: string;
  active: boolean;
  recognizedAt: string;
}

export interface Assignment {
  id: string;
  topicId: string;
  educationYear: number;
  userId: string;
  assignedAt: string;
  active: boolean;
}

export interface CertificateRecord {
  status: CertificateStatus;
  fileName: string | null;
  registeredAt: string | null;
  verifiedAt: string | null;
  submittedAt: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  source: InfoSource | null;
  checkedAt: string | null;
}

/** 과정별 공식 실적. 과정을 바꿔도 이 기록은 해당 과정에 남는다. */
export interface CourseResult {
  id: string;
  userId: string;
  courseId: string;
  applicationStatus: ApplicationStatus;
  /** null은 미확인, 0은 기관이 확인한 0% */
  progressPercent: number | null;
  completionStatus: CompletionStatus;
  completedAt: string | null;
  certificate: CertificateRecord;
  progressSource: SourceStamp | null;
  completionSource: SourceStamp | null;
  applicationSource: SourceStamp | null;
  updatedAt: string;
}

/** 필수교육 주제의 제출 사실. 선택한 과정의 이수증 상태와 별도로 보존한다. */
export interface TopicSubmission {
  status: TopicSubmissionStatus;
  /** 제출을 뒷받침하는 인정 과정. 제출 전이면 null. */
  evidenceCourseId: string | null;
  submittedAt: string | null;
}

/** 시간 충족 규칙. 합산은 확장 지점이며 M2-1 기본값은 단일 과정이다. */
export interface FulfillmentSettings {
  hoursAggregation: HoursAggregationMode;
}

/** 필수교육 배정. 선택 과정과 주제 제출을 과정별 실적과 분리한다. */
export interface PersonalTrainingRecord {
  id: string;
  assignmentId: string;
  userId: string;
  topicId: string;
  /** 현재 선택한 과정. 이전 과정 실적은 courseResults에 남는다. */
  courseId: string | null;
  topicSubmission: TopicSubmission;
  updatedAt: string;
}

export interface LearningSupportPreference {
  userId: string;
  enabled: boolean;
  updatedAt: string;
}

export interface AuditEvent {
  id: string;
  at: string;
  actorId: string;
  action: string;
  target: string;
  detail: string;
}

/** 브라우저 조회 결과. 과정 실적·이수와 분리하고, 실패를 정상 조회로 바꾸지 않는다. */
export type BrowserLookupKind = 'login' | 'search' | 'my_room';
export type BrowserLookupStatus = 'success' | 'failed';

export interface BrowserLookupCourseHit {
  externalCourseId: string;
  title: string;
  educationYear: number;
  hours: number;
  linkedCourseId: string | null;
}

export interface BrowserLookupRoomHit {
  externalCourseId: string;
  title: string;
  progressPercent: number | null;
  completed: boolean;
  /** 없으면 연도 미확인. 기존 조회 기록과도 호환한다. */
  educationYear?: number | null;
  linkedCourseId: string | null;
}

export interface BrowserLookupRecord {
  id: string;
  userId: string;
  institutionId: string;
  kind: BrowserLookupKind;
  status: BrowserLookupStatus;
  /** 이번 단계는 모의 기관 조회만 기록한다. 공식 조회로 표시하지 않는다. */
  source: 'mock';
  checkedAt: string;
  failureReason: string | null;
  query: string | null;
  courses: BrowserLookupCourseHit[];
  myRoom: BrowserLookupRoomHit[];
}

export interface EducationSnapshot {
  schemaVersion: number;
  organizations: OrganizationUnit[];
  users: UserAccount[];
  institutions: TrainingInstitution[];
  courses: TrainingCourse[];
  topics: MandatoryTopic[];
  topicRevisions: TopicRevision[];
  recognitions: TopicCourseRecognition[];
  assignments: Assignment[];
  records: PersonalTrainingRecord[];
  courseResults: CourseResult[];
  fulfillmentSettings: FulfillmentSettings;
  learningSupport: LearningSupportPreference[];
  audit: AuditEvent[];
  /** 없으면 빈 배열로 이전한다. 스키마 3 관리 동작은 유지한다. */
  browserLookups: BrowserLookupRecord[];
}

export interface SessionView {
  sessionId: string;
  userId: string;
  loginId: string;
  displayName: string;
  role: Role;
  organizationId: string;
  jobType: string;
}

export interface LearnerTopicView {
  assignmentId: string;
  topicId: string;
  educationYear: number;
  title: string;
  requiredHours: number;
  completionDeadline: string;
  certificateSubmissionDeadline: string;
  completionDeadlineState: DeadlineState;
  submissionDeadlineState: DeadlineState;
  applicationStatus: ApplicationStatus;
  progressPercent: number | null;
  /** 선택한 과정의 공식 이수 상태 */
  courseCompletionStatus: CompletionStatus;
  /** 요구시간 이상인 인정 과정의 공식 이수로 충족. 기본은 단일 과정. */
  completionStatus: CompletionStatus;
  /** 현재 선택한 과정의 이수증 상태 */
  certificateStatus: CertificateStatus;
  /** 필수교육 주제의 제출 사실. 과정을 바꿔도 유지한다. */
  topicSubmissionStatus: TopicSubmissionStatus;
  submissionEvidenceCourseId: string | null;
  submittedAt: string | null;
  courseTitle: string | null;
  institutionName: string | null;
  progressSource: SourceStamp | null;
  completionSource: SourceStamp | null;
}

export interface OrgSummaryRow {
  educationYear: number;
  organizationId: string;
  organizationName: string;
  assigned: number;
  notApplied: number;
  pending: number;
  inProgress: number;
  completed: number;
  submitted: number;
  completionOverdue: number;
  submissionOverdue: number;
}
