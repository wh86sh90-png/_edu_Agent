import type { IpcOutcome, LabEnv, ResultRow, RunKind, RunOutput } from '../shared/ipc';
import type { SessionSummary } from '../shared/types';
import type { ApiEnv, ApiResultRow, ApiRunKind, ApiVendorId } from '../shared/apiIpc';
import type { AgentEnv, AgentStatusView, CredentialPrecheck } from '../shared/agentIpc';
import type {
  LearnerTopicView,
  MandatoryTopic,
  OrgSummaryRow,
  SessionView,
  TopicRevision,
  TrainingCourse,
  TrainingInstitution,
  TopicCourseRecognition,
  OrganizationUnit,
  UserAccount,
} from '../shared/m2Types';
import type { IpcOutcome as AgentOutcome } from '../shared/ipc';

export interface LabApi {
  env(): Promise<LabEnv>;
  results(): Promise<ResultRow[]>;
  session(): Promise<IpcOutcome<SessionSummary>>;
  signIn(): Promise<IpcOutcome<RunOutput>>;
  signOut(): Promise<IpcOutcome<RunOutput>>;
  run(kind: RunKind): Promise<IpcOutcome<RunOutput>>;
  selectModel(slug: string): Promise<IpcOutcome<{ available: string[]; selected: string | null }>>;
}

export interface ApiLabApi {
  env(): Promise<ApiEnv>;
  saveKey(vendor: ApiVendorId, key: string): Promise<IpcOutcome<{ saved: boolean; savedAt?: string }>>;
  deleteKey(vendor: ApiVendorId): Promise<IpcOutcome<{ saved: boolean; savedAt?: string }>>;
  listModels(vendor: ApiVendorId): Promise<IpcOutcome<{ available: string[]; priced: string[]; selected: string | null }>>;
  selectModel(vendor: ApiVendorId, model: string): Promise<IpcOutcome<{ available: string[]; priced: string[]; selected: string | null }>>;
  run(vendor: ApiVendorId, kind: ApiRunKind): Promise<IpcOutcome<ApiResultRow>>;
  results(vendor: ApiVendorId): Promise<ApiResultRow[]>;
}

export interface AgentLabApi {
  env(): Promise<AgentOutcome<AgentEnv>>;
  saveCredentials(userId: string, password: string): Promise<AgentOutcome<void>>;
  precheckCredentials(): Promise<AgentOutcome<CredentialPrecheck>>;
  startMock(id: string): Promise<AgentOutcome<void>>;
  startLive(request: string, goal: { kind: string; courseId?: string; courseTitle?: string }): Promise<AgentOutcome<void>>;
  resumeRecovered(taskId: string): Promise<AgentOutcome<void>>;
  pause(): Promise<AgentOutcome<void>>;
  resume(): Promise<AgentOutcome<void>>;
  stop(): Promise<AgentOutcome<void>>;
  takeOver(): Promise<AgentOutcome<void>>;
  release(): Promise<AgentOutcome<void>>;
  decide(id: string, approved: boolean): Promise<AgentOutcome<boolean>>;
  status(): Promise<AgentOutcome<AgentStatusView>>;
  setLimits(limits: Record<string, number>): Promise<AgentOutcome<AgentEnv['limits']>>;
}

export interface M2LabApi {
  env(): Promise<IpcOutcome<{ liveAllowed: boolean; budget: { requests: number; maxRequests: number; costUsd: number; maxCostUsd: number; readable: boolean } }>>;
  login(loginId: string, password: string): Promise<IpcOutcome<SessionView>>;
  logout(): Promise<IpcOutcome<void>>;
  session(): Promise<IpcOutcome<SessionView | null>>;
  admin(sessionId: string): Promise<IpcOutcome<{
    topics: MandatoryTopic[];
    courses: TrainingCourse[];
    organizations: OrganizationUnit[];
    users: Array<Pick<UserAccount, 'id' | 'loginId' | 'displayName' | 'role' | 'organizationId' | 'jobType'>>;
    institutions: TrainingInstitution[];
    recognitions: TopicCourseRecognition[];
    revisions: TopicRevision[];
    records: LearnerTopicView[];
  }>>;
  saveTopic(sessionId: string, input: unknown): Promise<IpcOutcome<MandatoryTopic>>;
  registerCourse(sessionId: string, input: unknown): Promise<IpcOutcome<TrainingCourse>>;
  recognize(sessionId: string, topicId: string, courseId: string): Promise<IpcOutcome<void>>;
  capability(sessionId: string, institutionId: string, feature: string, allowed: boolean): Promise<IpcOutcome<void>>;
  myTopics(sessionId: string): Promise<IpcOutcome<LearnerTopicView[]>>;
  mockApply(sessionId: string, assignmentId: string, courseId: string): Promise<IpcOutcome<void>>;
  sync(sessionId: string, assignmentId: string, courseId: string): Promise<IpcOutcome<LearnerTopicView>>;
  certificate(sessionId: string, assignmentId: string, action: string, reason?: string): Promise<IpcOutcome<void>>;
  learningSupport(sessionId: string): Promise<IpcOutcome<boolean>>;
  setLearningSupport(sessionId: string, enabled: boolean): Promise<IpcOutcome<boolean>>;
  requestLearningSupport(sessionId: string): Promise<IpcOutcome<never>>;
  orgSummary(sessionId: string, educationYear: number): Promise<IpcOutcome<OrgSummaryRow[]>>;
  setMockState(sessionId: string, input: unknown): Promise<IpcOutcome<void>>;
}

declare global {
  interface Window {
    lab: LabApi;
    apiLab: ApiLabApi;
    agentLab: AgentLabApi;
    m2Lab: M2LabApi;
  }
}
