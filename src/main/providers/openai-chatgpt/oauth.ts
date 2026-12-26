import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FetchLike } from '../../net/http';
import { DYNAMIC_CLIENT_ID, REQUESTED_SCOPES, type OpenAIEndpoints } from './config';

export function base64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomUrlToken(bytes = 32): string {
  return base64url(randomBytes(bytes));
}

export function generatePkce(): { verifier: string; challenge: string } {
  const verifier = randomUrlToken(48);
  const challenge = base64url(createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

export interface AuthorizeParams {
  endpoints: OpenAIEndpoints;
  /** 신규 등록이면 undefined (dynamic_agent_client 사용) */
  issuedClientId?: string;
  hostId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
  agentNameHint?: string;
  idTokenHint?: string;
  loginHint?: string;
}

export function buildAuthorizeUrl(p: AuthorizeParams): string {
  const url = new URL(p.endpoints.authorizeUrl);
  const q = url.searchParams;
  q.set('client_id', p.issuedClientId ?? DYNAMIC_CLIENT_ID);
  if (!p.issuedClientId && p.agentNameHint) q.set('agent_name_hint', p.agentNameHint);
  q.set('ext_agent_host_id', p.hostId);
  q.set('response_type', 'code');
  q.set('redirect_uri', p.redirectUri);
  q.set('scope', REQUESTED_SCOPES.join(' '));
  q.set('resource', p.endpoints.resource);
  q.set('state', p.state);
  q.set('nonce', p.nonce);
  q.set('code_challenge_method', 'S256');
  q.set('code_challenge', p.codeChallenge);
  if (p.issuedClientId) {
    if (p.idTokenHint) q.set('id_token_hint', p.idTokenHint);
    if (p.loginHint) q.set('login_hint', p.loginHint);
  }
  return url.toString();
}

export interface CallbackResult {
  code?: string;
  state?: string;
  clientId?: string;
  scope?: string;
  error?: string;
}

export interface LoopbackListener {
  redirectUri: string;
  port: number;
  result: Promise<CallbackResult>;
  close(): void;
}

export class LoopbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LoopbackError';
  }
}

export interface LoopbackOptions {
  preferredPort?: number;
  /** 최초 등록은 문서 예시 포트(1455)를 유지하고, 이후 로그인에서만 다른 포트를 허용한다. */
  allowPortFallback: boolean;
  timeoutMs?: number;
  path?: string;
}

const DONE_HTML =
  '<!doctype html><meta charset="utf-8"><title>AI Provider Test Lab</title><p>인증 응답을 받았습니다. 이 창을 닫고 앱으로 돌아가세요.</p>';

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (e: Error) => reject(e);
    server.once('error', onError);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', onError);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

/** 127.0.0.1 전용 1회용 콜백 리스너. localhost 를 쓰지 않고, 경로가 다르거나 중복된 콜백은 무시/거부한다. */
export async function startLoopbackListener(opts: LoopbackOptions): Promise<LoopbackListener> {
  const path = opts.path ?? '/auth/callback';
  const timeoutMs = opts.timeoutMs ?? 5 * 60_000;
  let settled = false;
  let resolveResult!: (r: CallbackResult) => void;
  let rejectResult!: (e: Error) => void;
  const result = new Promise<CallbackResult>((res, rej) => {
    resolveResult = res;
    rejectResult = rej;
  });
  // 호출자가 아직 await 하지 않은 상태의 거부(타임아웃)로 인한 unhandled rejection 방지
  result.catch(() => undefined);

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method !== 'GET' || url.pathname !== path) {
      res.writeHead(404).end();
      return;
    }
    if (settled) {
      res.writeHead(409).end();
      return;
    }
    settled = true;
    const q = url.searchParams;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(DONE_HTML);
    const cb: CallbackResult = {};
    const code = q.get('code');
    const state = q.get('state');
    const clientId = q.get('client_id');
    const scope = q.get('scope');
    const error = q.get('error');
    if (code) cb.code = code;
    if (state) cb.state = state;
    if (clientId) cb.clientId = clientId;
    if (scope) cb.scope = scope;
    if (error) cb.error = error;
    resolveResult(cb);
    setImmediate(() => server.close());
  });

  const preferred = opts.preferredPort ?? 1455;
  let port: number;
  try {
    port = await listen(server, preferred);
  } catch (e) {
    if (!opts.allowPortFallback || (e as NodeJS.ErrnoException).code !== 'EADDRINUSE') {
      throw new LoopbackError(`콜백 포트 ${preferred} 를 열 수 없습니다: ${(e as Error).message}`);
    }
    port = await listen(server, 0);
  }

  const timer = setTimeout(() => {
    if (!settled) {
      settled = true;
      rejectResult(new LoopbackError('인증 콜백 대기 시간 초과'));
      server.close();
    }
  }, timeoutMs);
  timer.unref();

  return {
    redirectUri: `http://127.0.0.1:${port}${path}`,
    port,
    result,
    close() {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        rejectResult(new LoopbackError('인증 취소'));
      }
      server.close();
    },
  };
}

export interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  token_type?: string;
  expires_in: number;
  scope?: string;
  earliest_refresh_at?: string | number;
}

export class OAuthHttpError extends Error {
  constructor(
    readonly status: number,
    readonly errorCode: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = 'OAuthHttpError';
  }
}

async function postForm(fetchFn: FetchLike, url: string, body: Record<string, string>): Promise<Response> {
  return fetchFn(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(body).toString(),
  });
}

async function parseTokenResponse(res: Response): Promise<TokenResponse> {
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // 본문이 JSON 이 아니면 아래에서 상태코드로 판단한다. 본문 원문은 오류 메시지에 포함하지 않는다.
  }
  if (!res.ok) {
    const code = typeof json.error === 'string' ? json.error : undefined;
    throw new OAuthHttpError(res.status, code, `토큰 엔드포인트 오류 HTTP ${res.status}${code ? ` (${code})` : ''}`);
  }
  if (typeof json.access_token !== 'string' || typeof json.expires_in !== 'number') {
    throw new OAuthHttpError(res.status, 'invalid_token_response', '토큰 응답 형식이 올바르지 않습니다');
  }
  return json as unknown as TokenResponse;
}

export async function exchangeAuthorizationCode(
  fetchFn: FetchLike,
  endpoints: OpenAIEndpoints,
  p: { clientId: string; code: string; codeVerifier: string; redirectUri: string },
): Promise<TokenResponse> {
  const res = await postForm(fetchFn, endpoints.tokenUrl, {
    grant_type: 'authorization_code',
    client_id: p.clientId,
    code: p.code,
    code_verifier: p.codeVerifier,
    redirect_uri: p.redirectUri,
    resource: endpoints.resource,
  });
  return parseTokenResponse(res);
}

export async function refreshAccessToken(
  fetchFn: FetchLike,
  endpoints: OpenAIEndpoints,
  p: { clientId: string; refreshToken: string },
): Promise<TokenResponse> {
  const res = await postForm(fetchFn, endpoints.tokenUrl, {
    grant_type: 'refresh_token',
    client_id: p.clientId,
    refresh_token: p.refreshToken,
    resource: endpoints.resource,
  });
  return parseTokenResponse(res);
}

/** 성공은 HTTP 200(빈 본문 포함). 이미 무효인 토큰도 200 으로 응답한다고 문서화되어 있다. */
export async function revokeRefreshToken(
  fetchFn: FetchLike,
  revocationUrl: string,
  p: { clientId: string; refreshToken: string },
): Promise<boolean> {
  const res = await postForm(fetchFn, revocationUrl, {
    token: p.refreshToken,
    token_type_hint: 'refresh_token',
    client_id: p.clientId,
  });
  await res.arrayBuffer().catch(() => undefined);
  return res.status === 200;
}

export const REFRESH_TERMINAL_ERRORS = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
]);
