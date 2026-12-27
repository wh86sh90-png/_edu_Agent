import type { IpcOutcome, LabEnv, ResultRow, RunKind, RunOutput } from '../shared/ipc';
import type { SessionSummary } from '../shared/types';
import type { ApiEnv, ApiResultRow, ApiRunKind, ApiVendorId } from '../shared/apiIpc';
import type { AgentEnv, AgentStatusView, CredentialPrecheck } from '../shared/agentIpc';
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

declare global {
  interface Window {
    lab: LabApi;
    apiLab: ApiLabApi;
    agentLab: AgentLabApi;
  }
}
