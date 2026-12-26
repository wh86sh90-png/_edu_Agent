import type { Evidence, SessionSummary, Status } from './types';

export const IPC = {
  env: 'lab:env',
  results: 'lab:results',
  session: 'chatgpt:session',
  signIn: 'chatgpt:sign-in',
  signOut: 'chatgpt:sign-out',
  run: 'chatgpt:run',
} as const;

export type RunKind = 'models' | 'text' | 'stream' | 'image' | 'tools' | 'persistence' | 'usage';

export interface LabEnv {
  platform: string;
  liveAllowed: boolean;
  liveGateEnv: string;
  secureStorage: { available: boolean; backend: string };
}

export interface ResultRow {
  itemId: number;
  status: Status;
  evidence: Evidence;
  note: string;
  at: string;
}

export type IpcOutcome<T> = { ok: true; value: T } | { ok: false; error: string; recovery?: string };

export type SessionOutcome = IpcOutcome<SessionSummary>;
export interface RunOutput {
  summary: string;
  row?: ResultRow;
}
