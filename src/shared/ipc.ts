import type { Evidence, SessionSummary, Status } from './types';

export const IPC = {
  env: 'lab:env',
  results: 'lab:results',
  session: 'chatgpt:session',
  signIn: 'chatgpt:sign-in',
  signOut: 'chatgpt:sign-out',
  run: 'chatgpt:run',
  selectModel: 'chatgpt:select-model',
} as const;

export type RunKind = 'models' | 'text' | 'stream' | 'image' | 'tools' | 'tools_b' | 'persistence' | 'usage';

export interface LabEnv {
  platform: string;
  liveAllowed: boolean;
  liveGateEnv: string;
  secureStorage: { available: boolean; backend: string };
  /** 추론(POST /v1/responses) 호출 카운터. 상한은 기본 5회, 도구 스키마 거부가 발생한 경우에만 7회. */
  inference: {
    readable: boolean;
    used: number;
    limit: number;
    remaining: number;
    extended: boolean;
    error?: string;
  };
  /** 도구 스키마 변형 상태: A 거부 후에만 B 실행 가능 */
  tools: { variantARejected: boolean; variantBAvailable: boolean; variantBRejected: boolean };
  models: { available: string[]; selected: string | null };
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
