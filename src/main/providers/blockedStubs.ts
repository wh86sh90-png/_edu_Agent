import { ELIGIBILITY_MATRIX } from '../../shared/eligibility';
import type { IntegrationMode, ProviderId, SessionSummary } from '../../shared/types';
import {
  BlockedError,
  type AgentRuntimeProvider,
  type McpServerRef,
  type ModelInfo,
  type ModelProvider,
  type PolicyInfo,
  type ProviderError,
  type RuntimeCapabilities,
  type RuntimeEvent,
  type SignOutResult,
  type StreamEvent,
  type StreamRequest,
  type UsageInfo,
} from './types';

function rowFor(provider: ProviderId, mode: IntegrationMode) {
  const row = ELIGIBILITY_MATRIX.find((r) => r.provider === provider && r.mode === mode);
  if (!row) throw new Error(`적격성 행 없음: ${provider}/${mode}`);
  return row;
}

function policyFor(provider: ProviderId, mode: IntegrationMode, supported: PolicyInfo['supported']): PolicyInfo {
  const row = rowFor(provider, mode);
  return {
    provider,
    mode,
    supported,
    note: row.authTechnical.summary,
    sources: row.sources,
    checkedAt: row.checkedAt,
  };
}

/**
 * 직접 구독 OAuth 모델 호출 방식의 BLOCKED 스텁. 네트워크/인증/파일 접근 코드를 갖지 않는다.
 * (비공식 OAuth, 타 CLI 자격증명 읽기, API Key 입력 경로를 만들지 않는다.)
 */
export class BlockedDirectModelProvider implements ModelProvider {
  readonly mode = 'direct-model' as const;

  constructor(readonly id: ProviderId) {}

  policy(): PolicyInfo {
    return policyFor(this.id, 'direct-model', 'no');
  }

  private blocked(): never {
    const p = this.policy();
    throw new BlockedError(this.id, 'direct-model', p.note, p.sources);
  }

  signIn(): Promise<SessionSummary> {
    return Promise.reject(this.safe());
  }
  getSession(): Promise<SessionSummary> {
    return Promise.resolve({ connected: false, planUsageEnabled: false });
  }
  refresh(): Promise<SessionSummary> {
    return Promise.reject(this.safe());
  }
  signOut(): Promise<SignOutResult> {
    return Promise.resolve({ localCleared: true, remoteRevocation: 'not_applicable' });
  }
  listModels(): Promise<ModelInfo[]> {
    return Promise.reject(this.safe());
  }
  async *stream(_req: StreamRequest): AsyncIterable<StreamEvent> {
    this.blocked();
  }
  usageInfo(): Promise<UsageInfo> {
    return Promise.resolve({ availability: 'UNAVAILABLE', note: 'BLOCKED: 공식 개인 구독 인증 미지원', evidence: 'DOC' });
  }
  normalizeError(e: unknown): ProviderError {
    return {
      message: e instanceof Error ? e.message : 'BLOCKED',
      recovery: 'NONE',
      fallbackAllowed: false,
    };
  }

  private safe(): BlockedError {
    const p = this.policy();
    return new BlockedError(this.id, 'direct-model', p.note, p.sources);
  }
}

/**
 * Agent Runtime 방식의 미구현 스텁. M0 현 단계에서는 바이너리 설치·실행·로그인을 하지 않는다.
 * 문서 판정(서면 확인 필요 등)은 policy()로만 노출한다.
 */
export class UnimplementedAgentRuntimeProvider implements AgentRuntimeProvider {
  readonly mode = 'agent-runtime' as const;
  readonly credentialOwnership = 'runtime' as const;

  constructor(
    readonly id: ProviderId,
    readonly capabilities: RuntimeCapabilities,
    private readonly supported: PolicyInfo['supported'],
  ) {}

  policy(): PolicyInfo {
    return policyFor(this.id, 'agent-runtime', this.supported);
  }

  private notImplemented(): BlockedError {
    return new BlockedError(
      this.id,
      'agent-runtime',
      'M0 단계에서는 Runtime 바이너리 설치·실행·로그인을 하지 않는다(문서 검토와 인터페이스 설계만).',
      this.policy().sources,
    );
  }

  detectRuntime(): Promise<{ installed: boolean; version?: string; unmodifiedVerified: boolean }> {
    return Promise.reject(this.notImplemented());
  }
  authState(): Promise<{ authenticated: boolean }> {
    return Promise.reject(this.notImplemented());
  }
  startSession(_opts: { workspace: string; mcpServers?: McpServerRef[] }): Promise<{ sessionId: string }> {
    return Promise.reject(this.notImplemented());
  }
  async *prompt(_sessionId: string, _text: string): AsyncIterable<RuntimeEvent> {
    throw this.notImplemented();
  }
  cancel(_sessionId: string): Promise<void> {
    return Promise.reject(this.notImplemented());
  }
  closeSession(_sessionId: string): Promise<void> {
    return Promise.reject(this.notImplemented());
  }
}

export const claudeDirect = () => new BlockedDirectModelProvider('anthropic-claude');
export const geminiDirect = () => new BlockedDirectModelProvider('google-gemini');
export const claudeRuntime = () =>
  new UnimplementedAgentRuntimeProvider(
    'anthropic-claude',
    { acp: false, headless: true, mcp: true, asSubagentOrTool: false },
    'unclear',
  );
export const antigravityRuntime = () =>
  new UnimplementedAgentRuntimeProvider(
    'google-gemini',
    { acp: true, headless: true, mcp: true, asSubagentOrTool: true },
    'yes',
  );
