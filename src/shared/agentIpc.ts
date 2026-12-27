export interface AgentLimitsView {
  maxModelCalls: number;
  maxToolCalls: number;
  taskTimeoutMs: number;
  toolTimeoutMs: number;
  maxConsecutiveFailures: number;
}

export interface AgentTaskView {
  id: string;
  request: string;
  status: string;
  note?: string;
  verdict?: { ok: boolean; evidence: string };
}

export const AGENT_IPC = {
  env: 'agent:env',
  saveCredentials: 'agent:save-credentials',
  precheckCredentials: 'agent:precheck-credentials',
  startMock: 'agent:start-mock',
  startLive: 'agent:start-live',
  resumeRecovered: 'agent:resume-recovered',
  pause: 'agent:pause',
  resume: 'agent:resume',
  stop: 'agent:stop',
  takeOver: 'agent:take-over',
  release: 'agent:release',
  decide: 'agent:decide',
  status: 'agent:status',
  setLimits: 'agent:set-limits',
} as const;

export interface CredentialPrecheck {
  ok: boolean;
  reason: 'ok' | 'missing' | 'credentials' | 'navigation' | 'session' | 'timeout' | 'error';
  message: string;
}

export interface AgentEnv {
  lmsOrigin: string;
  credentialsSaved: boolean;
  limits: AgentLimitsView;
  liveModelAllowed: boolean;
  m1LiveAllowed: boolean;
  apiGateOpen: boolean;
  liveModelReason: string;
  scenarios: Array<{ id: string; title: string }>;
}

export interface AgentApiUsageView {
  requests: number;
  maxRequests: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  maxCostUsd: number;
  readable: boolean;
}

export interface AgentStatusView {
  task: AgentTaskView | null;
  pendingApproval: { id: string; tool: string; subject: { target: string; action: string }; requestedAt: string } | null;
  browser: string;
  downloads: Array<{ fileName: string; bytes: number; isPdf: boolean; courseId: string | null }>;
  events: Array<{ at: string; type: string; summary: string }>;
  recovering: AgentTaskView[];
  busy: boolean;
  apiUsage: AgentApiUsageView;
}
