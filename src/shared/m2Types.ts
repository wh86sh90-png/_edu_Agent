/** M2-1 필수교육 관리 데이터 모델. 모든 계정·조직·과정은 가상 데이터만 사용한다. */

export const EDUCATION_SCHEMA_VERSION = 2;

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

/** 필수교육 배정. 선택 과정과 충족 여부는 과정별 실적에서 계산한다. */
export interface PersonalTrainingRecord {
  id: string;
  assignmentId: string;
  userId: string;
  topicId: string;
  /** 현재 선택한 과정. 이전 과정 실적은 courseResults에 남는다. */
  courseId: string | null;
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
  learningSupport: LearningSupportPreference[];
  audit: AuditEvent[];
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
  /** 인정 과정 중 하나라도 공식 이수하면 충족 */
  completionStatus: CompletionStatus;
  certificateStatus: CertificateStatus;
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
