import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK } from 'jose';
import type { OpenAIEndpoints } from '../../src/main/providers/openai-chatgpt/config';
import { FORBIDDEN_BODY_FIELDS } from '../../src/main/providers/openai-chatgpt/responsesRequest';

/**
 * OpenAI Sign in with ChatGPT 사양(공식 문서)을 흉내내는 로컬 모의 서버.
 * 이 서버를 통과한 결과는 MOCK 증거이며 공급사 실서버 동작의 증거가 아니다.
 */

export type ResponsesScenario =
  | 'text'
  | 'long'
  | 'no_completed'
  | 'incomplete'
  | 'tool_call'
  | 'tool_call_always'
  | 'image_echo'
  | 'stream_failed_usage_limit'
  | { status: number; body: unknown };

interface CodeEntry {
  clientId: string;
  challenge: string;
  nonce: string;
  redirectUri: string;
  resource: string;
  scope: string;
  sub: string;
  email: string;
}

interface RefreshEntry {
  clientId: string;
  sub: string;
  email: string;
  scope: string;
  used: boolean;
}

export interface AuthorizeCapture {
  params: Record<string, string>;
}

export class MockOpenAI {
  private server!: Server;
  private keys!: { privateKey: CryptoKey; jwk: JWK };
  baseUrl = '';
  issuer = '';

  accountSub = 'user-sub-0001';
  accountEmail = 'student.test@example.com';
  grantScopes = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
  expiresIn = 3600;
  omitClientIdInNewRegistration = false;
  corruptIdTokenNonce = false;
  scenario: ResponsesScenario = 'text';
  models: Array<{ slug: string; display_name: string; visibility: string }> = [
    { slug: 'mock-model-a', display_name: 'Mock Model A', visibility: 'list' },
    { slug: 'mock-hidden', display_name: 'Hidden', visibility: 'hide' },
  ];
  nextTokenError: { status: number; error: string } | null = null;
  /** 'namespace' 변형(tools[].type=namespace)을 스키마 오류로 거부할지 */
  rejectNamespaceTools = false;
  revokeStatus = 200;
  /** 폐기된 refresh 토큰에 연결된 access 토큰을 즉시 무효화할지 */
  revokeInvalidatesAccessTokens = true;

  readonly authorizeCaptures: AuthorizeCapture[] = [];
  readonly tokenRequests: Array<Record<string, string>> = [];
  readonly responsesBodies: Array<Record<string, unknown>> = [];
  readonly revokeRequests: Array<Record<string, string>> = [];
  modelsCalls = 0;
  readonly issuedSecrets = new Set<string>();

  private clientCounter = 0;
  private codes = new Map<string, CodeEntry>();
  private accessTokens = new Map<string, { clientId: string; exp: number; refresh: string }>();
  private refreshTokens = new Map<string, RefreshEntry>();
  private currentRefreshByClient = new Map<string, string>();

  async start(): Promise<void> {
    const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'mock-key-1';
    jwk.alg = 'RS256';
    jwk.use = 'sig';
    this.keys = { privateKey, jwk };
    this.server = createServer((req, res) => {
      this.handle(req, res).catch((e) => {
        res.writeHead(500).end(String(e));
      });
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    const port = (this.server.address() as AddressInfo).port;
    this.baseUrl = `http://127.0.0.1:${port}`;
    this.issuer = this.baseUrl;
  }

  async stop(): Promise<void> {
    await new Promise<void>((r) => this.server.close(() => r()));
  }

  endpoints(): OpenAIEndpoints {
    return {
      issuer: this.issuer,
      authorizeUrl: `${this.baseUrl}/authorize`,
      tokenUrl: `${this.baseUrl}/oauth/token`,
      revocationUrl: `${this.baseUrl}/oauth/revoke`,
      discoveryUrl: `${this.baseUrl}/.well-known/openid-configuration`,
      jwksUri: `${this.baseUrl}/.well-known/jwks.json`,
      apiBase: `${this.baseUrl}/v1`,
      resource: `${this.baseUrl}/v1`,
    };
  }

  /** 시스템 브라우저를 대신하는 모의 사용자: 인증 URL 을 검증하고 콜백(redirect_uri)을 호출한다. */
  browser = async (authorizeUrl: string, opts: { deny?: boolean; tamperState?: boolean } = {}): Promise<void> => {
    const u = new URL(authorizeUrl);
    const params = Object.fromEntries(u.searchParams.entries());
    this.authorizeCaptures.push({ params });
    for (const k of ['state', 'nonce', 'code_challenge']) if (params[k]) this.issuedSecrets.add(params[k] as string);
    const redirect = new URL(params.redirect_uri as string);
    if (opts.deny) {
      redirect.searchParams.set('error', 'access_denied');
      redirect.searchParams.set('state', params.state as string);
      void fetch(redirect.toString());
      return;
    }
    let clientId = params.client_id as string;
    if (clientId === 'dynamic_agent_client') {
      this.clientCounter += 1;
      clientId = `oaiapp_mock_${this.clientCounter}`;
    }
    const code = `code_${randomBytes(8).toString('hex')}`;
    this.issuedSecrets.add(code);
    this.codes.set(code, {
      clientId,
      challenge: params.code_challenge as string,
      nonce: params.nonce as string,
      redirectUri: params.redirect_uri as string,
      resource: params.resource as string,
      scope: this.grantScopes,
      sub: this.accountSub,
      email: this.accountEmail,
    });
    redirect.searchParams.set('code', code);
    redirect.searchParams.set('state', opts.tamperState ? 'tampered' : (params.state as string));
    redirect.searchParams.set('scope', this.grantScopes.split(' ').join('+'));
    if (!(this.omitClientIdInNewRegistration && params.client_id === 'dynamic_agent_client')) {
      redirect.searchParams.set('client_id', clientId);
    }
    void fetch(redirect.toString());
  };

  /** 보관된 access 토큰을 서버 측에서 만료시킨다(401 재시도 시나리오). */
  expireAllAccessTokens(): void {
    for (const t of this.accessTokens.values()) t.exp = 0;
  }

  /** 새 refresh 토큰이 발급된 뒤 옛 refresh 토큰이 재사용되면 거부된다. */
  isRefreshTokenUsed(token: string): boolean {
    return this.refreshTokens.get(token)?.used ?? false;
  }

  private async idToken(c: { clientId: string; sub: string; email: string; nonce: string }): Promise<string> {
    return new SignJWT({ email: c.email, nonce: this.corruptIdTokenNonce ? 'wrong' : c.nonce })
      .setProtectedHeader({ alg: 'RS256', kid: 'mock-key-1' })
      .setIssuer(this.issuer)
      .setAudience(c.clientId)
      .setSubject(c.sub)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(this.keys.privateKey);
  }

  private issueTokens(clientId: string, sub: string, email: string, scope: string, nonce?: string) {
    const access = `mock_at_${randomBytes(12).toString('hex')}`;
    const refresh = `mock_rt_${randomBytes(12).toString('hex')}`;
    this.issuedSecrets.add(access);
    this.issuedSecrets.add(refresh);
    this.accessTokens.set(access, { clientId, exp: Date.now() + this.expiresIn * 1000, refresh });
    this.refreshTokens.set(refresh, { clientId, sub, email, scope, used: false });
    this.currentRefreshByClient.set(clientId, refresh);
    return { access, refresh, nonce, sub, email };
  }

  private body(req: IncomingMessage): Promise<string> {
    return new Promise((resolve) => {
      let s = '';
      req.on('data', (c) => (s += c));
      req.on('end', () => resolve(s));
    });
  }

  private json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
    res.writeHead(status, { 'content-type': 'application/json', 'x-request-id': 'req_mock_1', ...headers }).end(JSON.stringify(body));
  }

  private bearerOk(req: IncomingMessage): boolean {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    const t = m?.[1] ? this.accessTokens.get(m[1]) : undefined;
    return !!t && t.exp > Date.now();
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', this.baseUrl);
    if (url.pathname === '/.well-known/jwks.json') return this.json(res, 200, { keys: [this.keys.jwk] });
    if (url.pathname === '/oauth/token' && req.method === 'POST') return this.token(req, res);
    if (url.pathname === '/oauth/revoke' && req.method === 'POST') return this.revoke(req, res);
    if (url.pathname === '/v1/models') return this.modelsEndpoint(req, res);
    if (url.pathname === '/v1/responses' && req.method === 'POST') return this.responses(req, res);
    res.writeHead(404).end();
  }

  private async token(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const form = Object.fromEntries(new URLSearchParams(await this.body(req)).entries());
    this.tokenRequests.push(form);
    if (this.nextTokenError) {
      const e = this.nextTokenError;
      this.nextTokenError = null;
      return this.json(res, e.status, { error: e.error });
    }
    if (form.grant_type === 'authorization_code') {
      const entry = this.codes.get(form.code as string);
      if (!entry) return this.json(res, 400, { error: 'invalid_grant' });
      this.codes.delete(form.code as string);
      const verifierOk =
        createHash('sha256').update(form.code_verifier as string).digest('base64url') === entry.challenge;
      if (
        !verifierOk ||
        form.redirect_uri !== entry.redirectUri ||
        form.client_id !== entry.clientId ||
        form.resource !== entry.resource
      ) {
        return this.json(res, 400, { error: 'invalid_grant' });
      }
      const t = this.issueTokens(entry.clientId, entry.sub, entry.email, entry.scope, entry.nonce);
      return this.json(res, 200, {
        access_token: t.access,
        refresh_token: t.refresh,
        id_token: await this.idToken({ clientId: entry.clientId, sub: entry.sub, email: entry.email, nonce: entry.nonce }),
        token_type: 'Bearer',
        expires_in: this.expiresIn,
        scope: entry.scope,
      });
    }
    if (form.grant_type === 'refresh_token') {
      const rt = this.refreshTokens.get(form.refresh_token as string);
      if (!rt || rt.clientId !== form.client_id) return this.json(res, 400, { error: 'invalid_grant' });
      if (rt.used) return this.json(res, 400, { error: 'refresh_token_reused' });
      rt.used = true;
      const t = this.issueTokens(rt.clientId, rt.sub, rt.email, rt.scope);
      return this.json(res, 200, {
        access_token: t.access,
        refresh_token: t.refresh,
        token_type: 'Bearer',
        expires_in: this.expiresIn,
        scope: rt.scope,
      });
    }
    return this.json(res, 400, { error: 'unsupported_grant_type' });
  }

  private async revoke(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const form = Object.fromEntries(new URLSearchParams(await this.body(req)).entries());
    this.revokeRequests.push(form);
    if (this.revokeStatus !== 200) {
      res.writeHead(this.revokeStatus).end();
      return;
    }
    const rt = this.refreshTokens.get(form.token as string);
    if (rt) {
      rt.used = true;
      if (this.revokeInvalidatesAccessTokens) {
        for (const v of this.accessTokens.values()) if (v.refresh === form.token) v.exp = 0;
      }
    }
    res.writeHead(200).end();
  }

  private modelsEndpoint(req: IncomingMessage, res: ServerResponse): void {
    this.modelsCalls += 1;
    if (!this.bearerOk(req)) return this.json(res, 401, { detail: 'unauthorized' });
    this.json(res, 200, { models: this.models });
  }

  private sse(res: ServerResponse, events: Array<Record<string, unknown>>, opts: { split?: boolean } = {}): void {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'req_mock_1' });
    const raw = events.map((e) => `event: ${String(e.type)}\r\ndata: ${JSON.stringify(e)}\r\n\r\n`).join('');
    if (opts.split) {
      const mid = Math.floor(raw.length / 2);
      res.write(raw.slice(0, mid));
      setTimeout(() => res.end(raw.slice(mid)), 5);
    } else {
      res.end(raw);
    }
  }

  private async responses(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.bearerOk(req)) return this.json(res, 401, { detail: 'invalid token' });
    const body = JSON.parse(await this.body(req)) as Record<string, unknown>;
    this.responsesBodies.push(body);
    if (body.store !== false || body.stream !== true) {
      return this.json(res, 400, {
        error: { code: 'subscription_sharing_unsupported_capability', param: body.store !== false ? 'store' : 'stream', message: 'x' },
      });
    }
    for (const f of FORBIDDEN_BODY_FIELDS) {
      if (f in body) {
        return this.json(res, 400, { error: { code: 'subscription_sharing_unsupported_capability', param: f, message: 'x' } });
      }
    }
    const input = (body.input ?? []) as Array<Record<string, unknown>>;
    if (input.some((i) => i.role === 'system')) {
      return this.json(res, 400, { error: { code: 'invalid_request', param: 'input', message: 'x' } });
    }

    if (this.rejectNamespaceTools && Array.isArray(body.tools) && (body.tools as Array<{ type?: string }>).some((t) => t.type === 'namespace')) {
      return this.json(res, 400, {
        error: { code: 'subscription_sharing_unsupported_capability', param: 'tools[0].type', message: 'Unsupported tool type: namespace (contact a@b.example)' },
      });
    }
    const sc = this.scenario;
    if (typeof sc === 'object') return this.json(res, sc.status, sc.body);

    const delta = (d: string) => ({ type: 'response.output_text.delta', delta: d });
    const completed = { type: 'response.completed', response: { status: 'completed' } };
    switch (sc) {
      case 'text':
        return this.sse(res, [delta('OK-'), delta('M0'), completed], { split: true });
      case 'long':
        return this.sse(res, [...Array.from({ length: 6 }, (_, i) => delta(`chunk${i} `)), completed]);
      case 'no_completed':
        return this.sse(res, [delta('partial')]);
      case 'incomplete':
        return this.sse(res, [delta('x'), { type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } }]);
      case 'stream_failed_usage_limit':
        return this.sse(res, [
          delta('start'),
          { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'x' } } },
        ]);
      case 'image_echo': {
        const hasImage = JSON.stringify(input).includes('"input_image"');
        return this.sse(res, [delta(hasImage ? 'IMAGE-RECEIVED 빨강' : 'NO-IMAGE'), completed]);
      }
      case 'tool_call_always':
        return this.sse(res, [
          {
            type: 'response.output_item.done',
            item: {
              type: 'function_call',
              call_id: 'call_loop',
              name: 'get_training_progress',
              arguments: JSON.stringify({ employee_id: 'EMP-0001', course_code: 'SAFETY-101' }),
            },
          },
          completed,
        ]);
      case 'tool_call': {
        const output = input.find((i) => i.type === 'function_call_output');
        if (!output) {
          return this.sse(res, [
            {
              type: 'response.output_item.done',
              item: {
                type: 'function_call',
                call_id: 'call_1',
                name: 'get_training_progress',
                arguments: JSON.stringify({ employee_id: 'EMP-0001', course_code: 'SAFETY-101' }),
              },
            },
            completed,
          ]);
        }
        const parsed = JSON.parse(String(output.output)) as { progress_percent?: number };
        return this.sse(res, [delta(`진도율은 ${parsed.progress_percent ?? '?'}% 입니다.`), completed]);
      }
    }
  }
}
