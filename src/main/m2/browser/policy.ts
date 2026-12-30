import type { BrowserAccessPolicy, NavigationDecision } from '../../browser/accessPolicy';
import { isBlockedLiveHost } from './liveHosts';
import type { InstitutionBrowserProfile } from './types';

export function institutionAccessPolicy(profile: InstitutionBrowserProfile): BrowserAccessPolicy {
  return {
    decideRequest: (rawUrl, method) => decideInstitutionRequest(rawUrl, profile, method),
    resolveNavigation: (path) => resolveInstitutionNavigation(path, profile),
    isSensitiveUrl: (url) => isInstitutionSensitiveUrl(url, profile),
  };
}

const READ_METHODS = new Set(['GET', 'HEAD']);

export function decideInstitutionRequest(rawUrl: string, profile: InstitutionBrowserProfile, method = 'GET'): NavigationDecision {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: '잘못된 URL' };
  }
  if (u.protocol === 'data:' || u.protocol === 'blob:' || u.protocol === 'about:') return { allowed: true };
  if (isBlockedLiveHost(u.hostname)) return { allowed: false, reason: `실제 기관 호스트 차단: ${u.hostname}` };
  if (u.origin !== profile.allowedOrigin) return { allowed: false, reason: `허용되지 않은 오리진: ${u.origin}` };
  if (!profile.allowedPathPatterns.some((re) => re.test(u.pathname))) return { allowed: false, reason: `허용 목록 밖 경로: ${u.pathname}` };
  const verb = method.toUpperCase();
  if (READ_METHODS.has(verb)) return { allowed: true, url: u.toString() };
  if (verb === 'POST' && u.pathname === profile.loginPath) return { allowed: true, url: u.toString() };
  return { allowed: false, reason: `허용되지 않은 HTTP 메서드: ${verb}` };
}

export function resolveInstitutionNavigation(path: unknown, profile: InstitutionBrowserProfile): string {
  if (typeof path !== 'string' || path.length === 0 || path.length > 300) throw new Error('이동 경로는 1~300자 문자열이어야 합니다');
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\') || path.includes('..')) throw new Error('허용되지 않는 경로 형식입니다');
  const target = new URL(path, profile.allowedOrigin);
  const d = decideInstitutionRequest(target.toString(), profile);
  if (!d.allowed) throw new Error(d.reason ?? '허용되지 않은 경로');
  return target.toString();
}

export function isInstitutionSensitiveUrl(url: string, profile: InstitutionBrowserProfile): boolean {
  try {
    const parsed = new URL(url);
    if (isBlockedLiveHost(parsed.hostname)) return true;
    return profile.sensitivePathPatterns.some((re) => re.test(parsed.pathname));
  } catch {
    return true;
  }
}
