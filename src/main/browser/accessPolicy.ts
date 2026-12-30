import { decideRequest, isSensitivePath, resolveNavigation, type NavigationDecision } from './policy';

export type { NavigationDecision };

/** 브라우저 엔진이 이동·요청을 검사할 때 쓰는 접근 정책. 기관 화면 문구에 묶이지 않는다. */
export interface BrowserAccessPolicy {
  decideRequest(rawUrl: string, method?: string): NavigationDecision;
  resolveNavigation(path: unknown): string;
  isSensitiveUrl(url: string): boolean;
}

/** M1 모의 LMS 기본 정책. 기관별 정책이 없으면 이 정책을 쓴다. */
export function m1AccessPolicy(allowedOrigin: string): BrowserAccessPolicy {
  return {
    decideRequest: (rawUrl) => decideRequest(rawUrl, allowedOrigin),
    resolveNavigation: (path) => resolveNavigation(path, allowedOrigin),
    isSensitiveUrl: (url) => isSensitivePath(url),
  };
}
