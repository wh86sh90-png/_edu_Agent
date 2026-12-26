import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuthFlowError } from '../../src/main/providers/openai-chatgpt/adapter';
import { makeHarness, type Harness } from '../helpers/harness';
import { MockOpenAI } from '../helpers/mockOpenAI';

const mock = new MockOpenAI();
beforeAll(() => mock.start());
afterAll(() => mock.stop());

let h: Harness;
beforeEach(async () => {
  mock.grantScopes = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
  mock.omitClientIdInNewRegistration = false;
  mock.corruptIdTokenNonce = false;
  mock.nextTokenError = null;
  mock.accountSub = 'user-sub-0001';
  mock.authorizeCaptures.length = 0;
  mock.tokenRequests.length = 0;
  h = await makeHarness(mock);
  return () => h.cleanup();
});

async function failKind(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AuthFlowError) return e.kind;
    throw e;
  }
  return 'none';
}

describe('[MOCK] 인증 — 시스템 브라우저 + 루프백 + PKCE', () => {
  it('신규 등록 로그인: 요청 파라미터와 결과', async () => {
    const s = await h.provider.signIn();
    expect(s.connected).toBe(true);
    expect(s.planUsageEnabled).toBe(true);
    expect(s.accountLabel).toBe('s***@example.com');
    const q = mock.authorizeCaptures[0]!.params;
    expect(q.client_id).toBe('dynamic_agent_client');
    expect(q.agent_name_hint).toBe('AI Provider Test Lab');
    expect(q.ext_agent_host_id).toMatch(/^urn:uuid:/);
    expect(q.redirect_uri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
    expect(q.code_challenge_method).toBe('S256');
    expect(q.resource).toBe(mock.endpoints().resource);
    const tok = mock.tokenRequests[0]!;
    expect(tok.client_id).toMatch(/^oaiapp_mock_/);
    expect(tok.code_verifier).toBeTruthy();
    expect(h.opened).toHaveLength(1);
  });

  it('자격증명은 암호화되어 저장되고 평문 토큰이 디스크/로그에 없다', async () => {
    await h.provider.signIn();
    await h.provider.listModels();
    const dirFiles = await readdir(join(h.dir, 'credentials'));
    expect(dirFiles.length).toBeGreaterThan(0);
    const blobs = await Promise.all(dirFiles.map((f) => readFile(join(h.dir, 'credentials', f), 'utf8')));
    const hostFile = await readFile(join(h.dir, 'chatgpt-host.json'), 'utf8');
    const logs = h.log.lines.join('\n');
    for (const secret of mock.issuedSecrets) {
      for (const text of [...blobs, hostFile, logs]) expect(text).not.toContain(secret);
    }
    expect(logs).not.toContain(mock.accountEmail);
    expect(logs.length).toBeGreaterThan(0);
  });

  it('사용자가 거부하면 denied, 토큰 교환을 시도하지 않는다', async () => {
    const hd = await makeHarness(mock, { browserOpts: { deny: true } });
    expect(await failKind(hd.provider.signIn())).toBe('denied');
    expect(mock.tokenRequests).toHaveLength(0);
    expect((await hd.provider.getSession()).connected).toBe(false);
    await hd.cleanup();
  });

  it('state 불일치 콜백은 거부한다', async () => {
    const ht = await makeHarness(mock, { browserOpts: { tamperState: true } });
    expect(await failKind(ht.provider.signIn())).toBe('state_mismatch');
    expect(mock.tokenRequests).toHaveLength(0);
    await ht.cleanup();
  });

  it('신규 등록 콜백에 client_id 가 없으면 등록 미완료로 처리한다', async () => {
    mock.omitClientIdInNewRegistration = true;
    expect(await failKind(h.provider.signIn())).toBe('registration_incomplete');
    expect(mock.tokenRequests).toHaveLength(0);
  });

  it('ID 토큰 nonce 가 다르면 자격증명을 저장하지 않는다', async () => {
    mock.corruptIdTokenNonce = true;
    expect(await failKind(h.provider.signIn())).toBe('id_token_invalid');
    expect((await h.provider.getSession()).connected).toBe(false);
  });

  it('chatgpt.tokens.use.direct 가 부여되지 않으면 연결되지만 추론은 네트워크 호출 없이 거부한다', async () => {
    mock.grantScopes = 'openid profile email offline_access resource.invoke';
    const s = await h.provider.signIn();
    expect(s.connected).toBe(true);
    expect(s.planUsageEnabled).toBe(false);
    const before = mock.responsesBodies.length;
    const modelsBefore = mock.modelsCalls;
    await expect(
      (async () => {
        for await (const _ of h.provider.stream({ model: 'mock-model-a', input: [{ role: 'user', content: 'x' }] })) void _;
      })(),
    ).rejects.toMatchObject({ normalized: { code: 'plan_usage_not_granted', fallbackAllowed: false } });
    expect(mock.responsesBodies.length).toBe(before);
    await expect(h.provider.listModels()).rejects.toMatchObject({ normalized: { code: 'plan_usage_not_granted' } });
    expect(mock.modelsCalls).toBe(modelsBefore);
  });

  it('코드 교환이 invalid_grant 면 발급 client_id 를 보존해 다음 로그인에서 재사용한다', async () => {
    mock.nextTokenError = { status: 400, error: 'invalid_grant' };
    expect(await failKind(h.provider.signIn())).toBe('invalid_grant');
    const issued = mock.authorizeCaptures.length;
    const s = await h.provider.signIn();
    expect(s.connected).toBe(true);
    const second = mock.authorizeCaptures[issued]!.params;
    expect(second.client_id).toMatch(/^oaiapp_mock_/);
    expect(second.agent_name_hint).toBeUndefined();
  });

  it('재로그인은 같은 client_id 와 host id 를 사용하고 힌트를 보낸다', async () => {
    await h.provider.signIn();
    const firstHost = mock.authorizeCaptures[0]!.params.ext_agent_host_id;
    await h.provider.signIn();
    const q = mock.authorizeCaptures[1]!.params;
    expect(q.client_id).toMatch(/^oaiapp_mock_/);
    expect(q.agent_name_hint).toBeUndefined();
    expect(q.id_token_hint).toBeTruthy();
    expect(q.login_hint).toBe(mock.accountEmail);
    expect(q.ext_agent_host_id).toBe(firstHost);
  });

  it('재인증 계정이 다르면 기존 자격증명을 교체하지 않는다', async () => {
    await h.provider.signIn();
    mock.accountSub = 'someone-else';
    expect(await failKind(h.provider.signIn())).toBe('identity_mismatch');
    mock.accountSub = 'user-sub-0001';
    expect((await h.provider.getSession()).connected).toBe(true);
    await expect(h.provider.listModels()).resolves.toBeDefined();
  });

  it('앱 재시작(새 Provider 인스턴스, 같은 저장소)에서도 세션이 유지된다', async () => {
    await h.provider.signIn();
    const p2 = h.makeProvider();
    const s = await p2.getSession();
    expect(s.connected).toBe(true);
    expect((await p2.listModels()).map((m) => m.slug)).toEqual(['mock-model-a']);
  });

  it('보안 저장소가 안전하지 않으면 로그인 결과를 평문으로 저장하지 않는다', async () => {
    const hu = await makeHarness(mock);
    hu.encryptor.available = false;
    await expect(hu.provider.signIn()).rejects.toThrow();
    expect(await hu.store.count().catch(() => 0)).toBe(0);
    await hu.cleanup();
  });
});
