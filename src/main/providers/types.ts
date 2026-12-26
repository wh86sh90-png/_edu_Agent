import type { Evidence, IntegrationMode, ProviderId, SessionSummary, Status } from '../../shared/types';

/** 두 연동 방식이 공유하는 최소 공통 계약. 인증 방식·호출 단위가 달라 나머지는 의도적으로 분리한다. */
export interface ProviderBase {
  readonly id: ProviderId;
  readonly mode: IntegrationMode;
  policy(): PolicyInfo;
}

export interface PolicyInfo {
  provider: ProviderId;
  mode: IntegrationMode;
  /** 공식 인증 방식이 이 연동 방식에 존재/허용되는지(문서 기준) */
  supported: 'yes' | 'conditional' | 'no' | 'unclear';
  /** BLOCKED 사유 또는 조건/미확정 사항 */
  note: string;
  sources: string[];
  checkedAt: string;
}

export class BlockedError extends Error {
  constructor(
    readonly provider: ProviderId,
    readonly mode: IntegrationMode,
    readonly reason: string,
    readonly sources: string[],
  ) {
    super(`BLOCKED(${provider}/${mode}): ${reason}`);
    this.name = 'BlockedError';
  }
}

export interface ModelInfo {
  slug: string;
  displayName: string;
}

export type StreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'tool_call'; callId: string; name: string; arguments: string }
  | { type: 'completed'; text: string; requestId?: string }
  | { type: 'failed'; code: string; message: string; param?: string; detail?: string; requestId?: string }
  | { type: 'incomplete'; reason: string };

export type Recovery =
  | 'RELOGIN'
  | 'BACKOFF'
  | 'OPEN_USAGE_SETTINGS'
  | 'REMOVE_CAPABILITY'
  | 'EXPLAIN_NOT_ELIGIBLE'
  | 'CHECK_CONFIGURATION'
  | 'NONE';

export interface ProviderError {
  status?: number;
  code?: string;
  param?: string;
  message: string;
  /** 서버 오류 메시지를 마스킹·절단한 요약(민감정보 제거). 표시용이며 판단 로직에 쓰지 않는다. */
  detail?: string;
  requestId?: string;
  recovery: Recovery;
  /** 다른 과금 경로로의 자동 폴백은 어떤 경우에도 허용하지 않는다. */
  fallbackAllowed: false;
}

export interface UsageInfo {
  /** 프로그램적 조회 수단이 문서에 없으면 UNAVAILABLE */
  availability: 'UNAVAILABLE' | 'PARTIAL';
  manageUrl?: string;
  note: string;
  evidence: Evidence;
}

export interface StreamRequest {
  model: string;
  input: ResponseInputItem[];
  instructions?: string;
  tools?: ToolDefinition[];
  signal?: AbortSignal;
}

export type ResponseInputItem =
  | { role: 'user' | 'assistant' | 'developer'; content: string | ContentPart[] }
  | { type: 'function_call'; call_id: string; name: string; arguments: string }
  | { type: 'function_call_output'; call_id: string; output: string };

export type ContentPart =
  | { type: 'input_text'; text: string }
  | { type: 'input_image'; image_url: string };

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** 인증 수명주기. 추론 호출과 분리한다. */
export interface CredentialSession {
  signIn(opts?: { newProfile?: boolean }): Promise<SessionSummary>;
  getSession(): Promise<SessionSummary>;
  signOut(): Promise<SignOutResult>;
  usageInfo(): Promise<UsageInfo>;
}

/** 모델 추론. 인증 방식(구독 OAuth 또는 API Key)을 드러내지 않는다. */
export interface InferenceClient {
  listModels(): Promise<ModelInfo[]>;
  stream(req: StreamRequest): AsyncIterable<StreamEvent>;
}

/** 모델 직접 호출 방식 (예: Responses API). 인증정보를 앱(main 프로세스)이 보관한다. */
export interface ModelProvider extends ProviderBase, CredentialSession, InferenceClient {
  readonly mode: 'direct-model';
  refresh(): Promise<SessionSummary>;
  normalizeError(e: unknown): ProviderError;
}

export interface SignOutResult {
  localCleared: boolean;
  remoteRevocation: 'confirmed' | 'unconfirmed' | 'not_applicable';
}

export type RuntimeEvent =
  | { type: 'message'; text: string }
  | { type: 'tool_call'; name: string; summary: string }
  | { type: 'permission_request'; id: string; summary: string }
  | { type: 'done'; status: Status }
  | { type: 'error'; message: string };

/**
 * 공급사의 공식 Agent Runtime(수정되지 않은 바이너리)을 프로세스로 실행하는 방식.
 * 불변 조건:
 *  - credentialOwnership 은 항상 'runtime' 이다. 앱은 토큰/세션을 읽거나 저장하거나 전달하지 않는다.
 *  - 로그인은 런타임이 자체 흐름으로 수행하며 앱은 그 상태(인증됨/아님)만 질의할 수 있다.
 *  - 런타임을 원시 모델 프록시(자체 에이전트 루프의 추론 백엔드)로 쓰지 않는다. 그래서 ModelProvider 와 타입을 공유하지 않는다.
 *  - 이번 M0 단계에서는 인터페이스 설계와 문서 검토만 하며 구현체는 BLOCKED/미구현 스텁이다.
 */
export interface AgentRuntimeProvider extends ProviderBase {
  readonly mode: 'agent-runtime';
  readonly credentialOwnership: 'runtime';
  readonly capabilities: RuntimeCapabilities;
  detectRuntime(): Promise<{ installed: boolean; version?: string; unmodifiedVerified: boolean }>;
  authState(): Promise<{ authenticated: boolean }>;
  startSession(opts: { workspace: string; mcpServers?: McpServerRef[] }): Promise<{ sessionId: string }>;
  prompt(sessionId: string, text: string): AsyncIterable<RuntimeEvent>;
  cancel(sessionId: string): Promise<void>;
  closeSession(sessionId: string): Promise<void>;
}

export interface RuntimeCapabilities {
  acp: boolean;
  headless: boolean;
  mcp: boolean;
  asSubagentOrTool: boolean;
}

export interface McpServerRef {
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  url?: string;
}
