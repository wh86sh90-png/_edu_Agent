import type { IpcOutcome, LabEnv, ResultRow, RunKind, RunOutput } from '../shared/ipc';
import type { SessionSummary } from '../shared/types';

export interface LabApi {
  env(): Promise<LabEnv>;
  results(): Promise<ResultRow[]>;
  session(): Promise<IpcOutcome<SessionSummary>>;
  signIn(): Promise<IpcOutcome<RunOutput>>;
  signOut(): Promise<IpcOutcome<RunOutput>>;
  run(kind: RunKind): Promise<IpcOutcome<RunOutput>>;
  selectModel(slug: string): Promise<IpcOutcome<{ available: string[]; selected: string | null }>>;
}

declare global {
  interface Window {
    lab: LabApi;
  }
}
