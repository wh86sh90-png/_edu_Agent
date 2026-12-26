import type { SessionSummary } from '../../../shared/types';
import { LiveNotAllowedError } from '../../live/gate';
import { NetworkPolicyError, type FetchLike } from '../../net/http';
import { InferenceBudgetError } from '../../net/inferenceBudget';
import type { SafeLogger } from '../../security/logger';
import { maskEmail } from '../../security/redactor';
import type { SecureStore } from '../../security/secureStore';
import type {
  ModelInfo,
  ModelProvider,
  PolicyInfo,
  ProviderError,
  SignOutResult,
  StreamEvent,
  StreamRequest,
  UsageInfo,
} from '../types';
import { ProviderHttpError, listModels as clientListModels, streamResponse, type StreamOptions } from './client';
import {
  AGENT_NAME_HINT,
  OFFICIAL_ENDPOINTS,
  OPENAI_USAGE_SETTINGS_URL,
  PLAN_USAGE_SCOPE,
  type OpenAIEndpoints,
} from './config';
import { IdTokenError, verifyIdToken } from './idToken';
import {
  OAuthHttpError,
  buildAuthorizeUrl,
  exchangeAuthorizationCode,
  generatePkce,
  randomUrlToken,
  startLoopbackListener,
} from './oauth';
import {
  HostIdStore,
  NotSignedInError,
  ReauthRequiredError,
  TemporaryRefreshError,
  TokenManager,
  type CredentialRecord,
} from './tokens';
import { normalizeOpenAIError } from './errors';
import { ELIGIBILITY_MATRIX } from '../../../shared/eligibility';

export class AuthFlowError extends Error {
  constructor(
    readonly kind: 'denied' | 'state_mismatch' | 'registration_incomplete' | 'client_mismatch' | 'identity_mismatch' | 'invalid_grant' | 'plan_usage_not_granted' | 'id_token_invalid' | 'other',
    message: string,
  ) {
    super(message);
    this.name = 'AuthFlowError';
  }
}

export interface OpenAIChatGPTDeps {
  store: SecureStore;
  hostIdFile: string;
  fetch: FetchLike;
  log: SafeLogger;
  /** 시스템 브라우저 열기(Electron shell.openExternal). 테스트에서는 모의 브라우저를 주입한다. */
  openBrowser: (url: string) => Promise<void>;
  endpoints?: OpenAIEndpoints;
  loopbackPort?: number;
  callbackTimeoutMs?: number;
  now?: () => number;
}

const PENDING_CLIENT_KEY = 'openai-chatgpt:pending-client';

export class OpenAIChatGPTProvider implements ModelProvider {
  readonly id = 'openai-chatgpt' as const;
  readonly mode = 'direct-model' as const;
  readonly tokens: TokenManager;
  private readonly endpoints: OpenAIEndpoints;
  private readonly hostIds: HostIdStore;
  /** 도구 스키마 변형. 워크플로우는 이 값을 넘기지 않고, 구독 모듈이 요청에 넣는다. */
  private toolVariant: StreamOptions['toolVariant'];

  constructor(private readonly d: OpenAIChatGPTDeps) {
    this.endpoints = d.endpoints ?? OFFICIAL_ENDPOINTS;
    this.hostIds = new HostIdStore(d.hostIdFile);
    this.tokens = new TokenManager({
      store: d.store,
      fetch: d.fetch,
      endpoints: this.endpoints,
      log: d.log,
      ...(d.now ? { now: d.now } : {}),
    });
  }

  policy(): PolicyInfo {
    const row = ELIGIBILITY_MATRIX.find((r) => r.provider === 'openai-chatgpt' && r.mode === 'direct-model');
    return {
      provider: 'openai-chatgpt',
      mode: 'direct-model',
      supported: 'conditional',
      note: row?.institutionalDeployment.summary ?? '',
      sources: row?.sources ?? [],
      checkedAt: row?.checkedAt ?? '',
    };
  }

  async signIn(opts: { newProfile?: boolean } = {}): Promise<SessionSummary> {
    const log = this.d.log;
    const hostId = await this.hostIds.getOrCreate();
    const existing = opts.newProfile ? null : await this.tokens.getRegistration();
    const pending = existing ? null : await this.d.store.get<string>(PENDING_CLIENT_KEY);
    const issuedClientId = existing?.client_id ?? pending ?? undefined;
    const prior = existing ? await this.tokens.getActive() : null;

    const listener = await startLoopbackListener({
      ...(this.d.loopbackPort !== undefined ? { preferredPort: this.d.loopbackPort } : {}),
      allowPortFallback: issuedClientId !== undefined || this.d.loopbackPort === 0,
      ...(this.d.callbackTimeoutMs ? { timeoutMs: this.d.callbackTimeoutMs } : {}),
    });
    try {
      const state = randomUrlToken();
      const nonce = randomUrlToken();
      const pkce = generatePkce();
      const url = buildAuthorizeUrl({
        endpoints: this.endpoints,
        ...(issuedClientId ? { issuedClientId } : {}),
        hostId,
        redirectUri: listener.redirectUri,
        state,
        nonce,
        codeChallenge: pkce.challenge,
        ...(issuedClientId ? {} : { agentNameHint: AGENT_NAME_HINT }),
        ...(prior?.id_token ? { idTokenHint: prior.id_token } : {}),
        ...(existing?.email ? { loginHint: existing.email } : {}),
      });
      log.info('시스템 브라우저로 인증 시작', { reauthorization: issuedClientId !== undefined });
      await this.d.openBrowser(url);

      const cb = await listener.result;
      if (cb.error) {
        if (cb.error === 'access_denied' && cb.state === state) throw new AuthFlowError('denied', '사용자가 권한 부여를 거부했습니다');
        throw new AuthFlowError('other', `인증 오류 응답: ${cb.error}`);
      }
      if (cb.state !== state) throw new AuthFlowError('state_mismatch', 'state 불일치: 콜백을 거부했습니다');
      if (!cb.code) throw new AuthFlowError('other', '콜백에 code 가 없습니다');

      let clientId = issuedClientId;
      if (!existing) {
        if (!cb.clientId || cb.clientId === 'dynamic_agent_client') {
          throw new AuthFlowError('registration_incomplete', '신규 등록 콜백에 발급 client_id 가 없어 등록 미완료로 처리합니다');
        }
        clientId = cb.clientId;
        // 코드 교환이 실패해도 재시도에서 같은 등록을 재사용하도록 먼저 보존한다.
        await this.d.store.put(PENDING_CLIENT_KEY, clientId);
      } else if (cb.clientId && cb.clientId !== existing.client_id) {
        throw new AuthFlowError('client_mismatch', '콜백의 client_id 가 선택된 계정과 다릅니다: 거부');
      }
      if (!clientId) throw new AuthFlowError('registration_incomplete', 'client_id 를 알 수 없습니다');

      let tokenResp;
      try {
        tokenResp = await exchangeAuthorizationCode(this.d.fetch, this.endpoints, {
          clientId,
          code: cb.code,
          codeVerifier: pkce.verifier,
          redirectUri: listener.redirectUri,
        });
      } catch (e) {
        if (e instanceof OAuthHttpError && e.errorCode === 'invalid_grant') {
          throw new AuthFlowError('invalid_grant', '인증 코드가 만료/무효입니다. 발급 client_id 를 유지한 채 새로 인증하세요');
        }
        throw e;
      }
      if (!tokenResp.id_token) throw new AuthFlowError('id_token_invalid', 'ID 토큰이 응답에 없습니다');
      let identity;
      try {
        identity = await verifyIdToken(this.d.fetch, {
          idToken: tokenResp.id_token,
          jwksUri: this.endpoints.jwksUri,
          issuer: this.endpoints.issuer,
          audience: clientId,
          nonce,
        });
      } catch (e) {
        if (e instanceof IdTokenError) throw new AuthFlowError('id_token_invalid', e.message);
        throw e;
      }
      if (existing && existing.subject !== identity.subject) {
        throw new AuthFlowError('identity_mismatch', '재인증된 계정이 선택한 계정과 달라 자격증명을 교체하지 않았습니다');
      }

      const scopes = (tokenResp.scope ?? '').split(/\s+/).filter(Boolean);
      const now = (this.d.now ?? Date.now)();
      const rec: CredentialRecord = {
        issuer: identity.issuer,
        subject: identity.subject,
        client_id: clientId,
        ext_agent_host_id: hostId,
        id_token: tokenResp.id_token,
        access_token: tokenResp.access_token,
        token_type: tokenResp.token_type ?? 'Bearer',
        expires_at: now + tokenResp.expires_in * 1000,
        scopes,
        saved_at: new Date(now).toISOString(),
      };
      if (identity.email) rec.email = identity.email;
      if (tokenResp.refresh_token) rec.refresh_token = tokenResp.refresh_token;
      await this.tokens.save(rec);
      await this.d.store.delete(PENDING_CLIENT_KEY);
      log.info('로그인 완료', { planUsageScopeGranted: scopes.includes(PLAN_USAGE_SCOPE), scopeCount: scopes.length });
      return this.summarize(rec);
    } finally {
      listener.close();
    }
  }

  private summarize(rec: CredentialRecord | null): SessionSummary {
    if (!rec) return { connected: false, planUsageEnabled: false };
    return {
      connected: true,
      accountLabel: rec.email ? maskEmail(rec.email) : `acct-${rec.subject.slice(0, 6)}`,
      planUsageEnabled: this.tokens.hasPlanUsage(rec),
      expiresAt: new Date(rec.expires_at).toISOString(),
    };
  }

  async getSession(): Promise<SessionSummary> {
    return this.summarize(await this.tokens.getActive());
  }

  async refresh(): Promise<SessionSummary> {
    return this.summarize(await this.tokens.refresh());
  }

  async signOut(): Promise<SignOutResult> {
    let revocationUrl = this.endpoints.revocationUrl;
    if (!revocationUrl) {
      try {
        const res = await this.d.fetch(this.endpoints.discoveryUrl, { headers: { accept: 'application/json' } });
        if (res.ok) revocationUrl = ((await res.json()) as { revocation_endpoint?: string }).revocation_endpoint;
      } catch {
        // discovery 실패 → 원격 폐기 미확인으로 처리
      }
    }
    const r = await this.tokens.signOut(revocationUrl);
    return { localCleared: r.localCleared, remoteRevocation: r.remote };
  }

  private async requireUsableSession(): Promise<void> {
    const rec = await this.tokens.getActive();
    if (!rec) throw new NotSignedInError();
    if (!this.tokens.hasPlanUsage(rec)) {
      throw new ProviderHttpError({
        code: 'plan_usage_not_granted',
        message: `ChatGPT 플랜 사용 권한(${PLAN_USAGE_SCOPE})이 부여되지 않았습니다. 추론을 진행하지 않습니다.`,
        recovery: 'EXPLAIN_NOT_ELIGIBLE',
        fallbackAllowed: false,
      });
    }
  }

  async listModels(): Promise<ModelInfo[]> {
    await this.requireUsableSession();
    return this.withAuthRetry((token) => clientListModels(this.d.fetch, this.endpoints, token));
  }

  private async withAuthRetry<T>(fn: (token: string) => Promise<T>): Promise<T> {
    let token = await this.tokens.getValidAccessToken();
    try {
      return await fn(token);
    } catch (e) {
      if (e instanceof ProviderHttpError && e.normalized.status === 401 && !e.normalized.code) {
        token = (await this.tokens.refresh()).access_token;
        return fn(token);
      }
      throw e;
    }
  }

  /** 구독 전용 도구 스키마 변형. 공용 도구 루프는 이 메서드를 호출하지 않는다. */
  setToolVariant(variant: StreamOptions['toolVariant']): void {
    this.toolVariant = variant;
  }

  async *stream(req: StreamRequest, opts: StreamOptions = {}): AsyncGenerator<StreamEvent> {
    await this.requireUsableSession();
    let token = await this.tokens.getValidAccessToken();
    let retried = false;
    const streamOpts: StreamOptions = { ...opts, ...(opts.toolVariant ?? this.toolVariant ? { toolVariant: opts.toolVariant ?? this.toolVariant } : {}) };
    for (;;) {
      try {
        yield* streamResponse(this.d.fetch, this.endpoints, token, req, streamOpts);
        return;
      } catch (e) {
        if (!retried && e instanceof ProviderHttpError && e.normalized.status === 401 && !e.normalized.code) {
          retried = true;
          token = (await this.tokens.refresh()).access_token;
          continue;
        }
        throw e;
      }
    }
  }

  usageInfo(): Promise<UsageInfo> {
    return Promise.resolve({
      availability: 'UNAVAILABLE',
      manageUrl: OPENAI_USAGE_SETTINGS_URL,
      note: `프로그램적 사용량 조회 수단이 공식 문서에서 확인되지 않았다. ${PLAN_USAGE_SCOPE} 플랜 사용량은 ChatGPT 설정 → Usage 에서 수동 확인한다(MANUAL).`,
      evidence: 'DOC',
    });
  }

  normalizeError(e: unknown): ProviderError {
    const base = { fallbackAllowed: false as const };
    if (e instanceof ProviderHttpError) return e.normalized;
    if (e instanceof NotSignedInError || e instanceof ReauthRequiredError) {
      return { ...base, message: e.message, recovery: 'RELOGIN' };
    }
    if (e instanceof TemporaryRefreshError) return { ...base, message: e.message, recovery: 'BACKOFF' };
    if (e instanceof InferenceBudgetError) {
      return { ...base, code: `inference_budget_${e.kind}`, message: e.message, recovery: 'NONE' };
    }
    if (e instanceof LiveNotAllowedError || e instanceof NetworkPolicyError) {
      return { ...base, message: e.message, recovery: 'NONE' };
    }
    if (e instanceof AuthFlowError) {
      return { ...base, code: e.kind, message: e.message, recovery: e.kind === 'invalid_grant' ? 'RELOGIN' : 'NONE' };
    }
    return { ...normalizeOpenAIError({}), message: e instanceof Error ? e.message : '알 수 없는 오류' };
  }
}
