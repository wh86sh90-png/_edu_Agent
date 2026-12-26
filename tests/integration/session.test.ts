import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NotSignedInError, ReauthRequiredError, TemporaryRefreshError } from '../../src/main/providers/openai-chatgpt/tokens';
import { makeHarness, type Harness } from '../helpers/harness';
import { MockOpenAI } from '../helpers/mockOpenAI';

const mock = new MockOpenAI();
beforeAll(() => mock.start());
afterAll(() => mock.stop());

let h: Harness;
beforeEach(async () => {
  mock.nextTokenError = null;
  mock.revokeStatus = 200;
  mock.expiresIn = 3600;
  mock.tokenRequests.length = 0;
  mock.revokeRequests.length = 0;
  h = await makeHarness(mock);
  await h.provider.signIn();
  mock.tokenRequests.length = 0;
  return () => h.cleanup();
});

const refreshCalls = () => mock.tokenRequests.filter((r) => r.grant_type === 'refresh_token');

describe('[MOCK] 세션 갱신 / 만료', () => {
  it('만료 임박 시 갱신하고 refresh token 이 회전한다', async () => {
    const before = await h.provider.tokens.getActive();
    h.now.t += 58 * 60_000;
    const token = await h.provider.tokens.getValidAccessToken();
    const after = await h.provider.tokens.getActive();
    expect(token).toBe(after!.access_token);
    expect(after!.access_token).not.toBe(before!.access_token);
    expect(after!.refresh_token).not.toBe(before!.refresh_token);
    expect(mock.isRefreshTokenUsed(before!.refresh_token!)).toBe(true);
    expect(refreshCalls()).toHaveLength(1);
  });

  it('동시 갱신 요청은 직렬화되어 서버에 한 번만 간다', async () => {
    h.now.t += 59 * 60_000;
    const tokens = await Promise.all(Array.from({ length: 6 }, () => h.provider.tokens.getValidAccessToken()));
    expect(new Set(tokens).size).toBe(1);
    expect(refreshCalls()).toHaveLength(1);
    expect((await h.provider.getSession()).connected).toBe(true);
  });

  it('만료 전에는 갱신하지 않는다', async () => {
    await h.provider.tokens.getValidAccessToken();
    expect(refreshCalls()).toHaveLength(0);
  });

  it.each(['invalid_grant', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused', 'invalid_refresh_token', 'token_expired'])(
    '종료성 오류 %s: 토큰 폐기 + 재인증 요구, 등록(client_id)은 보존',
    async (error) => {
      mock.nextTokenError = { status: 400, error };
      h.now.t += 59 * 60_000;
      await expect(h.provider.tokens.getValidAccessToken()).rejects.toBeInstanceOf(ReauthRequiredError);
      expect((await h.provider.getSession()).connected).toBe(false);
      expect(await h.provider.tokens.getRegistration()).not.toBeNull();
      expect(h.provider.normalizeError(new ReauthRequiredError(error)).recovery).toBe('RELOGIN');
    },
  );

  it('invalid_client 는 설정 오류로 취급하되 토큰을 지우지 않는다', async () => {
    mock.nextTokenError = { status: 401, error: 'invalid_client' };
    h.now.t += 59 * 60_000;
    await expect(h.provider.tokens.getValidAccessToken()).rejects.toBeInstanceOf(ReauthRequiredError);
    expect((await h.provider.tokens.getActive())?.refresh_token).toBeTruthy();
  });

  it('일시 오류(5xx)는 자격증명을 유지하고 백오프 안내를 준다', async () => {
    mock.nextTokenError = { status: 503, error: 'temporarily_unavailable' };
    h.now.t += 59 * 60_000;
    const err = await h.provider.tokens.getValidAccessToken().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TemporaryRefreshError);
    expect(h.provider.normalizeError(err).recovery).toBe('BACKOFF');
    expect((await h.provider.getSession()).connected).toBe(true);
    await expect(h.provider.tokens.getValidAccessToken()).resolves.toBeTruthy();
  });

  it('서버가 access token 을 먼저 만료시키면 401 후 한 번만 갱신·재시도한다', async () => {
    mock.expireAllAccessTokens();
    const models = await h.provider.listModels();
    expect(models).toHaveLength(1);
    expect(refreshCalls()).toHaveLength(1);
  });
});

describe('[MOCK] 연결 해제', () => {
  it('원격 폐기 확인 후 로컬 토큰 삭제, 등록은 보존, 이후 호출은 거부', async () => {
    const rec = await h.provider.tokens.getActive();
    const r = await h.provider.signOut();
    expect(r).toEqual({ localCleared: true, remoteRevocation: 'confirmed' });
    expect(mock.revokeRequests[0]).toMatchObject({ token: rec!.refresh_token, token_type_hint: 'refresh_token', client_id: rec!.client_id });
    expect((await h.provider.getSession()).connected).toBe(false);
    expect(await h.provider.tokens.getRegistration()).not.toBeNull();
    await expect(h.provider.listModels()).rejects.toBeInstanceOf(NotSignedInError);
    expect(mock.isRefreshTokenUsed(rec!.refresh_token!)).toBe(true);
  });

  it('폐기된 토큰으로 서버 호출이 실패함을 확인한다(서버 측 무효화)', async () => {
    const rec = await h.provider.tokens.getActive();
    await h.provider.signOut();
    const res = await fetch(`${mock.baseUrl}/v1/models`, { headers: { authorization: `Bearer ${rec!.access_token}` } });
    expect(res.status).toBe(401);
  });

  it('원격 폐기를 확인하지 못해도 로컬은 삭제하고 unconfirmed 로 보고한다', async () => {
    mock.revokeStatus = 500;
    const r = await h.provider.signOut();
    expect(r).toEqual({ localCleared: true, remoteRevocation: 'unconfirmed' });
    expect(mock.revokeRequests.length).toBe(3);
    expect((await h.provider.getSession()).connected).toBe(false);
  });

  it('로그아웃 후 재로그인하면 같은 client_id 를 재사용한다', async () => {
    const reg = await h.provider.tokens.getRegistration();
    await h.provider.signOut();
    mock.authorizeCaptures.length = 0;
    const s = await h.provider.signIn();
    expect(s.connected).toBe(true);
    expect(mock.authorizeCaptures[0]!.params.client_id).toBe(reg!.client_id);
    expect(mock.authorizeCaptures[0]!.params.id_token_hint).toBeUndefined();
  });

  it('이미 로그아웃된 상태에서의 signOut 은 안전하다', async () => {
    await h.provider.signOut();
    const r = await h.provider.signOut();
    expect(r.localCleared).toBe(false);
  });
});
