import { isLiveAllowed, LiveNotAllowedError } from '../live/gate';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class NetworkPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NetworkPolicyError';
  }
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

export interface GuardedFetchOptions {
  /** 실서비스 허용 호스트(예: auth.openai.com, api.openai.com). 라이브 게이트가 열린 경우에만 사용 가능. */
  allowedRemoteHosts: readonly string[];
  liveAllowed?: () => boolean;
  fetchImpl?: FetchLike;
  /** 지정하면 POST /v1/responses 를 전송 직전에 센다(실패·재시도 포함). 상한이면 요청 없이 오류를 던진다. */
  inferenceBudget?: { reserve(): Promise<void> };
}

function isInferenceRequest(url: URL, init: RequestInit | undefined): boolean {
  if ((init?.method ?? 'GET').toUpperCase() !== 'POST') return false;
  const path = url.pathname.replace(/\/{2,}/g, '/');
  return path === '/v1/responses' || path.startsWith('/v1/responses/');
}

/**
 * 허용 목록 기반 fetch. 루프백(모의 서버)은 항상 허용, 원격 호스트는 허용 목록 + https + 라이브 게이트가 모두 충족돼야 한다.
 * 리다이렉트는 따라가지 않는다(허용 목록 우회 방지).
 */
export function createGuardedFetch(opts: GuardedFetchOptions): FetchLike {
  const impl: FetchLike = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const live = opts.liveAllowed ?? (() => isLiveAllowed());
  return async (input, init) => {
    const url = new URL(input);
    const countable = opts.inferenceBudget !== undefined && isInferenceRequest(url, init);
    if (LOOPBACK.has(url.hostname)) {
      if (countable) await opts.inferenceBudget?.reserve();
      return impl(input, { ...init, redirect: 'manual' });
    }
    if (url.protocol !== 'https:') throw new NetworkPolicyError(`https 가 아닌 원격 요청 차단: ${url.protocol}`);
    if (!opts.allowedRemoteHosts.includes(url.hostname)) {
      throw new NetworkPolicyError(`허용 목록 밖 호스트 요청 차단: ${url.hostname}`);
    }
    if (!live()) throw new LiveNotAllowedError(url.hostname);
    if (countable) await opts.inferenceBudget?.reserve();
    return impl(input, { ...init, redirect: 'manual' });
  };
}
