import { ApiGateClosedError } from '../live/apiGate';
import { NetworkPolicyError, type FetchLike } from './http';
import type { ApiBudget } from './apiBudget';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

export type ApiRequestClass = 'catalog' | 'inference' | 'deny';

export interface ApiFetchOptions {
  vendor: string;
  /** 실서비스 호스트. 이 연결의 게이트가 열린 경우에만 사용 가능. */
  allowedRemoteHosts: readonly string[];
  isOpen: () => boolean;
  budget: ApiBudget;
  /** 허용 경로 분류표. 표에 없는 요청은 보내지 않는다. */
  classify: (method: string, path: string) => ApiRequestClass;
  /** 추론 요청의 최악 비용(마이크로달러). 가격을 모르거나 입력이 너무 크면 오류를 던진다. */
  worstCaseMicroUsd: (body: string) => number;
  fetchImpl?: FetchLike;
  /** M2 유료 경로는 루프백 모의 서버에도 게이트를 적용한다. 기본값은 기존 연결을 유지한다. */
  enforceGateOnLoopback?: boolean;
}

/**
 * 공식 API 연결 전용 guarded fetch. 연결마다 별도 인스턴스를 만든다.
 * 검사 순서: https·호스트 → 게이트 → 분류 → 예산 예약 → 전송. 리다이렉트는 따라가지 않는다.
 * 게이트가 닫혀 있으면 카운터는 늘지 않는다. 실패·재실행도 모두 센다.
 */
export function createApiFetch(opts: ApiFetchOptions): FetchLike {
  const impl: FetchLike = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  return async (input, init) => {
    const url = new URL(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const loopback = LOOPBACK.has(url.hostname);
    if (!loopback) {
      if (url.protocol !== 'https:') throw new NetworkPolicyError(`https 가 아닌 원격 요청 차단: ${url.protocol}`);
      if (!opts.allowedRemoteHosts.includes(url.hostname)) {
        throw new NetworkPolicyError(`허용 목록 밖 호스트 요청 차단: ${url.hostname}`);
      }
      if (!opts.isOpen()) throw new ApiGateClosedError(opts.vendor);
    } else if (opts.enforceGateOnLoopback && !opts.isOpen()) {
      throw new ApiGateClosedError(opts.vendor);
    }
    const kind = opts.classify(method, url.pathname.replace(/\/{2,}/g, '/'));
    if (kind === 'deny') throw new NetworkPolicyError(`분류표에 없는 요청 차단: ${method} ${url.pathname}`);
    if (kind === 'catalog') {
      await opts.budget.reserveCatalog();
      return impl(input, { ...init, redirect: 'manual' });
    }
    const body = typeof init?.body === 'string' ? init.body : '';
    const reservation = await opts.budget.reserveInference(opts.worstCaseMicroUsd(body));
    const res = await impl(input, { ...init, redirect: 'manual' });
    return withReservation(res, reservation);
  };
}

const reservations = new WeakMap<Response, string>();

function withReservation(res: Response, id: string): Response {
  reservations.set(res, id);
  return res;
}

export function reservationOf(res: Response): string | undefined {
  return reservations.get(res);
}
