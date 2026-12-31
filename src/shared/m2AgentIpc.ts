/** M2-4 자연어 필수교육 조회 IPC. 기존 M2-3 버튼 IPC와 분리한다. */

export const M2_AGENT_IPC = {
  ask: 'm2:agent-ask',
  status: 'm2:agent-status',
  pause: 'm2:agent-pause',
  resume: 'm2:agent-resume',
  stop: 'm2:agent-stop',
  takeOver: 'm2:agent-take-over',
  release: 'm2:agent-release',
} as const;

export type EducationAgentStatus =
  | 'idle'
  | 'RUNNING'
  | 'PAUSED'
  | 'USER_CONTROL'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'STOPPED'
  | 'REFUSED'
  | 'BUDGET_EXHAUSTED';

export interface EducationAgentTopicView {
  title: string;
  educationYear: number;
  requiredHours: number;
  completionDeadline: string;
  certificateSubmissionDeadline: string;
  completionStatus: 'completed' | 'not_completed';
  courseTitle: string | null;
  progressPercent: number | null;
  progressLabel: string;
}

export interface EducationAgentLinkedCourse {
  externalCourseId: string;
  title: string;
  educationYear: number | null;
  linkedCourseId: string | null;
  linkedCourseTitle: string | null;
  recognized: boolean;
  recognizedTopicTitles: string[];
  officialProgressPercent: number | null;
  officialProgressLabel: string;
  officialCompletionStatus: 'completed' | 'not_completed' | null;
  browserProgressPercent: number | null;
  browserProgressLabel: string | null;
  browserCompleted: boolean | null;
  linkState: 'linked' | 'unlinked';
}

export interface EducationAgentEvidence {
  taskId: string;
  userId: string;
  startedAt: string;
  topics: EducationAgentTopicView[];
  courses: EducationAgentLinkedCourse[];
  lookupIds: string[];
  source: 'mock' | 'internal';
  officialRecordsUnchanged: boolean;
  browserProgressIsReference: true;
}

/** M2 LIVE 보고서에 담기는 공급사 API 오류 요약(비밀값 없음). */
export interface EducationAgentApiError {
  status?: number;
  code?: string;
  param?: string;
  requestId?: string;
  detail?: string;
  message: string;
}

export interface EducationAgentAnswer {
  taskId: string | null;
  status: EducationAgentStatus;
  summary: string;
  failureReason: string | null;
  apiError?: EducationAgentApiError | null;
  evidence: EducationAgentEvidence | null;
  modelCalls: number;
  toolCalls: number;
  paidCalls: number;
  toolsUsed: string[];
}

export interface EducationAgentStatusView {
  running: boolean;
  status: EducationAgentStatus;
  answer: EducationAgentAnswer | null;
}
