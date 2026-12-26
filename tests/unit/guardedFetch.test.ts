import { describe, expect, it, vi } from 'vitest';
import { isLiveAllowed, LIVE_CONSENT_ENV, LIVE_CONSENT_VALUE, LiveNotAllowedError } from '../../src/main/live/gate';
import { createGuardedFetch, NetworkPolicyError } from '../../src/main/net/http';
import { OPENAI_REMOTE_HOSTS } from '../../src/main/providers/openai-chatgpt/config';

const ok = () => Promise.resolve(new Response('{}'));

describe('라이브 게이트', () => {
  it('기본값은 비허용, 정확한 값일 때만 열린다', () => {
    expect(isLiveAllowed({})).toBe(false);
    expect(isLiveAllowed({ [LIVE_CONSENT_ENV]: '1' })).toBe(false);
    expect(isLiveAllowed({ [LIVE_CONSENT_ENV]: 'true' })).toBe(false);
    expect(isLiveAllowed({ [LIVE_CONSENT_ENV]: LIVE_CONSENT_VALUE })).toBe(true);
  });

  it('이 테스트 프로세스에서는 게이트가 닫혀 있다', () => {
    expect(isLiveAllowed()).toBe(false);
  });
});

describe('guarded fetch', () => {
  it('게이트가 닫혀 있으면 OpenAI 공식 호스트 요청을 네트워크에 내보내지 않는다', async () => {
    const impl = vi.fn(ok);
    const f = createGuardedFetch({ allowedRemoteHosts: OPENAI_REMOTE_HOSTS, liveAllowed: () => false, fetchImpl: impl });
    await expect(f('https://auth.openai.com/api/accounts/oauth/token')).rejects.toBeInstanceOf(LiveNotAllowedError);
    await expect(f('https://api.openai.com/v1/responses')).rejects.toBeInstanceOf(LiveNotAllowedError);
    expect(impl).not.toHaveBeenCalled();
  });

  it('게이트가 열려도 허용 목록 밖 호스트와 http 원격은 차단한다', async () => {
    const impl = vi.fn(ok);
    const f = createGuardedFetch({ allowedRemoteHosts: OPENAI_REMOTE_HOSTS, liveAllowed: () => true, fetchImpl: impl });
    await expect(f('https://evil.example.com/x')).rejects.toBeInstanceOf(NetworkPolicyError);
    await expect(f('http://api.openai.com/v1/models')).rejects.toBeInstanceOf(NetworkPolicyError);
    await expect(f('https://chatgpt.com/backend-api/x')).rejects.toBeInstanceOf(NetworkPolicyError);
    expect(impl).not.toHaveBeenCalled();
  });

  it('루프백은 항상 허용하고 리다이렉트를 따라가지 않는다', async () => {
    const impl = vi.fn((_u: string, init?: RequestInit) => {
      expect(init?.redirect).toBe('manual');
      return ok();
    });
    const f = createGuardedFetch({ allowedRemoteHosts: OPENAI_REMOTE_HOSTS, liveAllowed: () => false, fetchImpl: impl });
    await f('http://127.0.0.1:9/x');
    expect(impl).toHaveBeenCalledTimes(1);
  });
});
