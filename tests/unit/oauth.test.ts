import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { OFFICIAL_ENDPOINTS } from '../../src/main/providers/openai-chatgpt/config';
import { buildAuthorizeUrl, generatePkce, LoopbackError, startLoopbackListener } from '../../src/main/providers/openai-chatgpt/oauth';
import { createServer } from 'node:http';

const common = {
  endpoints: OFFICIAL_ENDPOINTS,
  hostId: 'urn:uuid:11111111-1111-4111-8111-111111111111',
  redirectUri: 'http://127.0.0.1:1455/auth/callback',
  state: 's',
  nonce: 'n',
  codeChallenge: 'c',
};

describe('PKCE / 인증 URL', () => {
  it('S256 챌린지가 verifier 의 SHA-256 base64url 과 같다', () => {
    const { verifier, challenge } = generatePkce();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
  });

  it('최초 등록: dynamic_agent_client + agent_name_hint, 힌트 없음', () => {
    const q = new URL(buildAuthorizeUrl({ ...common, agentNameHint: 'AI Provider Test Lab', idTokenHint: 'x', loginHint: 'y' })).searchParams;
    expect(q.get('client_id')).toBe('dynamic_agent_client');
    expect(q.get('agent_name_hint')).toBe('AI Provider Test Lab');
    expect(q.get('id_token_hint')).toBeNull();
    expect(q.get('login_hint')).toBeNull();
    expect(q.get('redirect_uri')).toContain('127.0.0.1');
    expect(q.get('resource')).toBe('https://api.openai.com/v1');
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('scope')?.split(' ')).toEqual(
      expect.arrayContaining(['openid', 'offline_access', 'resource.invoke', 'chatgpt.tokens.use.direct']),
    );
  });

  it('재인증: 발급 client_id 사용, agent_name_hint 제외, 힌트 포함', () => {
    const q = new URL(
      buildAuthorizeUrl({ ...common, issuedClientId: 'oaiapp_x', agentNameHint: 'N', idTokenHint: 'IDT', loginHint: 'a@b.co' }),
    ).searchParams;
    expect(q.get('client_id')).toBe('oaiapp_x');
    expect(q.get('agent_name_hint')).toBeNull();
    expect(q.get('id_token_hint')).toBe('IDT');
    expect(q.get('login_hint')).toBe('a@b.co');
  });
});

describe('루프백 콜백 리스너', () => {
  it('127.0.0.1 에서 콜백을 한 번만 받고 두 번째는 409', async () => {
    const l = await startLoopbackListener({ preferredPort: 0, allowPortFallback: true, timeoutMs: 3000 });
    expect(l.redirectUri.startsWith('http://127.0.0.1:')).toBe(true);
    const wrong = await fetch(`http://127.0.0.1:${l.port}/other?code=zzz`);
    expect(wrong.status).toBe(404);
    const ok = await fetch(`${l.redirectUri}?code=c1&state=s1&client_id=oaiapp_1`);
    expect(ok.status).toBe(200);
    const dup = await fetch(`${l.redirectUri}?code=c2&state=s2`).catch(() => null);
    expect(dup === null || dup.status === 409).toBe(true);
    expect(await l.result).toEqual({ code: 'c1', state: 's1', clientId: 'oaiapp_1' });
    l.close();
  });

  it('타임아웃이면 거부된다', async () => {
    const l = await startLoopbackListener({ preferredPort: 0, allowPortFallback: true, timeoutMs: 50 });
    await expect(l.result).rejects.toBeInstanceOf(LoopbackError);
  });

  it('close() 하면 결과 대기가 취소로 거부된다', async () => {
    const l = await startLoopbackListener({ preferredPort: 0, allowPortFallback: true, timeoutMs: 3000 });
    l.close();
    await expect(l.result).rejects.toBeInstanceOf(LoopbackError);
  });

  it('포트 점유 시: 최초 등록은 폴백 금지, 이후 로그인은 임의 포트 허용', async () => {
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(0, '127.0.0.1', r));
    const busy = (blocker.address() as { port: number }).port;
    await expect(startLoopbackListener({ preferredPort: busy, allowPortFallback: false })).rejects.toBeInstanceOf(LoopbackError);
    const l = await startLoopbackListener({ preferredPort: busy, allowPortFallback: true, timeoutMs: 1000 });
    expect(l.port).not.toBe(busy);
    l.close();
    blocker.close();
  });

  it('error 파라미터(access_denied)를 전달한다', async () => {
    const l = await startLoopbackListener({ preferredPort: 0, allowPortFallback: true, timeoutMs: 3000 });
    await fetch(`${l.redirectUri}?error=access_denied&state=s`);
    expect((await l.result).error).toBe('access_denied');
    l.close();
  });
});
