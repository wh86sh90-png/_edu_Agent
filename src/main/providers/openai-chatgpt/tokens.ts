import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { FetchLike } from '../../net/http';
import type { SecureStore } from '../../security/secureStore';
import type { SafeLogger } from '../../security/logger';
import { PLAN_USAGE_SCOPE, type OpenAIEndpoints } from './config';
import { OAuthHttpError, REFRESH_TERMINAL_ERRORS, refreshAccessToken, revokeRefreshToken } from './oauth';

export interface CredentialRecord {
  email?: string;
  issuer: string;
  subject: string;
  client_id: string;
  ext_agent_host_id: string;
  id_token?: string;
  access_token: string;
  refresh_token?: string;
  token_type: string;
  /** epoch ms */
  expires_at: number;
  scopes: string[];
  saved_at: string;
}

/** 로그아웃 후에도 보존하는 등록 정보(토큰 없음). 재로그인 시 client_id 재사용과 login_hint 에 쓴다. */
export interface RegistrationRecord {
  client_id: string;
  subject: string;
  email?: string;
}

export class NotSignedInError extends Error {
  constructor() {
    super('로그인되어 있지 않습니다');
    this.name = 'NotSignedInError';
  }
}

export class ReauthRequiredError extends Error {
  constructor(readonly reason: string) {
    super(`재인증이 필요합니다: ${reason}`);
    this.name = 'ReauthRequiredError';
  }
}

export class TemporaryRefreshError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TemporaryRefreshError';
  }
}

export class HostIdStore {
  constructor(private readonly file: string) {}

  /** 개인 식별값이 아닌 불투명 UUID. 최초 1회 생성 후 재사용한다. */
  async getOrCreate(): Promise<string> {
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8')) as { ext_agent_host_id?: string };
      if (parsed.ext_agent_host_id?.startsWith('urn:uuid:')) return parsed.ext_agent_host_id;
    } catch {
      // 없으면 새로 만든다
    }
    const id = `urn:uuid:${randomUUID()}`;
    await mkdir(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify({ ext_agent_host_id: id }), { mode: 0o600 });
    await rename(tmp, this.file);
    return id;
  }
}

const ACTIVE_KEY = 'openai-chatgpt:active';
const credKey = (clientId: string, sub: string) => `openai-chatgpt:cred:${clientId}:${sub}`;
const regKey = (clientId: string, sub: string) => `openai-chatgpt:reg:${clientId}:${sub}`;

export interface TokenManagerDeps {
  store: SecureStore;
  fetch: FetchLike;
  endpoints: OpenAIEndpoints;
  log: SafeLogger;
  now?: () => number;
}

export class TokenManager {
  private refreshing: Promise<CredentialRecord> | null = null;
  private readonly now: () => number;

  constructor(private readonly d: TokenManagerDeps) {
    this.now = d.now ?? Date.now;
  }

  async getActive(): Promise<CredentialRecord | null> {
    const ptr = await this.d.store.get<{ clientId: string; subject: string }>(ACTIVE_KEY);
    if (!ptr) return null;
    return this.d.store.get<CredentialRecord>(credKey(ptr.clientId, ptr.subject));
  }

  async getRegistration(): Promise<RegistrationRecord | null> {
    const ptr = await this.d.store.get<{ clientId: string; subject: string }>(ACTIVE_KEY);
    if (!ptr) return null;
    return this.d.store.get<RegistrationRecord>(regKey(ptr.clientId, ptr.subject));
  }

  /** 새 계정 자격증명을 저장하고 활성 계정으로 지정한다. 다른 계정의 레코드는 건드리지 않는다. */
  async save(rec: CredentialRecord): Promise<void> {
    await this.d.store.put(credKey(rec.client_id, rec.subject), rec);
    const reg: RegistrationRecord = { client_id: rec.client_id, subject: rec.subject };
    if (rec.email) reg.email = rec.email;
    await this.d.store.put(regKey(rec.client_id, rec.subject), reg);
    await this.d.store.put(ACTIVE_KEY, { clientId: rec.client_id, subject: rec.subject });
  }

  async clearTokens(): Promise<boolean> {
    const ptr = await this.d.store.get<{ clientId: string; subject: string }>(ACTIVE_KEY);
    if (!ptr) return false;
    return this.d.store.delete(credKey(ptr.clientId, ptr.subject));
  }

  hasPlanUsage(rec: CredentialRecord): boolean {
    return rec.scopes.includes(PLAN_USAGE_SCOPE);
  }

  /** 만료 임박 시 갱신한다. 동일 세션의 갱신은 직렬화(회전 refresh token 경쟁 방지). */
  async getValidAccessToken(skewMs = 5 * 60_000): Promise<string> {
    const rec = await this.getActive();
    if (!rec) throw new NotSignedInError();
    if (rec.expires_at - this.now() > skewMs) return rec.access_token;
    return (await this.refresh()).access_token;
  }

  async refresh(): Promise<CredentialRecord> {
    if (this.refreshing) return this.refreshing;
    this.refreshing = this.doRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async doRefresh(): Promise<CredentialRecord> {
    const rec = await this.getActive();
    if (!rec) throw new NotSignedInError();
    if (!rec.refresh_token) throw new ReauthRequiredError('refresh token 없음');
    try {
      const t = await refreshAccessToken(this.d.fetch, this.d.endpoints, {
        clientId: rec.client_id,
        refreshToken: rec.refresh_token,
      });
      const next: CredentialRecord = {
        ...rec,
        access_token: t.access_token,
        refresh_token: t.refresh_token ?? rec.refresh_token,
        token_type: t.token_type ?? rec.token_type,
        expires_at: this.now() + t.expires_in * 1000,
        scopes: t.scope ? t.scope.split(/\s+/).filter(Boolean) : rec.scopes,
        saved_at: new Date(this.now()).toISOString(),
      };
      if (t.id_token) next.id_token = t.id_token;
      await this.save(next);
      this.d.log.info('토큰 갱신 성공', { rotated: next.refresh_token !== rec.refresh_token });
      return next;
    } catch (e) {
      if (e instanceof OAuthHttpError) {
        if (e.errorCode === 'invalid_client') {
          throw new ReauthRequiredError('invalid_client: 클라이언트 설정 오류(재인증으로 해결되지 않을 수 있음)');
        }
        if (e.errorCode && REFRESH_TERMINAL_ERRORS.has(e.errorCode)) {
          await this.clearTokens();
          this.d.log.warn('refresh token 사용 불가 → 토큰 폐기, 재인증 필요', { code: e.errorCode });
          throw new ReauthRequiredError(e.errorCode);
        }
        throw new TemporaryRefreshError(`갱신 실패 HTTP ${e.status}`);
      }
      throw new TemporaryRefreshError('갱신 중 네트워크 오류');
    }
  }

  /**
   * 로그아웃: 원격 폐기 시도 → 로컬 토큰 삭제. 등록(client_id)과 host ID 는 보존한다.
   * 원격 폐기를 확인하지 못해도 로컬 삭제는 수행하고 그 사실을 반환한다.
   */
  async signOut(revocationUrl: string | undefined, retries = 2): Promise<{ localCleared: boolean; remote: 'confirmed' | 'unconfirmed' }> {
    const rec = await this.getActive();
    if (!rec) return { localCleared: false, remote: 'confirmed' };
    let remote: 'confirmed' | 'unconfirmed' = 'unconfirmed';
    if (rec.refresh_token && revocationUrl) {
      for (let i = 0; i <= retries && remote !== 'confirmed'; i += 1) {
        try {
          if (await revokeRefreshToken(this.d.fetch, revocationUrl, { clientId: rec.client_id, refreshToken: rec.refresh_token })) {
            remote = 'confirmed';
          }
        } catch {
          // 네트워크 실패는 재시도 후 미확인으로 처리
        }
        if (remote !== 'confirmed' && i < retries) await new Promise((r) => setTimeout(r, 50 * 2 ** i));
      }
    }
    const localCleared = await this.clearTokens();
    this.d.log.info('로그아웃', { localCleared, remote });
    return { localCleared, remote };
  }
}

export const credentialDir = (userData: string) => join(userData, 'credentials');
