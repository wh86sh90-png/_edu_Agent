/**
 * 브라우저 접근 범위 정책. 모의 LMS 의 허용된 업무 경로만 통과시킨다.
 * 시나리오 제어 경로(/__), 외부 오리진, 허용 목록 밖 경로는 모두 차단한다.
 */

const ALLOWED_PATHS: RegExp[] = [
  /^\/$/,
  /^\/login$/,
  /^\/logout$/,
  /^\/courses$/,
  /^\/courses\/[A-Z]-\d{3}$/,
  /^\/courses\/[A-Z]-\d{3}\/enroll$/,
  /^\/my$/,
  /^\/learn\/[A-Z]-\d{3}$/,
  /^\/learn\/[A-Z]-\d{3}\/progress$/,
  /^\/certificate\/[A-Z]-\d{3}$/,
  /^\/health$/,
];

/** 로그인 자격증명이 입력되는 화면. 이 화면의 캡처·텍스트 요약은 모델에 보내지 않는다. */
export const SENSITIVE_PATHS: RegExp[] = [/^\/login$/];

export interface NavigationDecision {
  allowed: boolean;
  reason?: string;
  url?: string;
}

export function decideRequest(rawUrl: string, allowedOrigin: string): NavigationDecision {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: '잘못된 URL' };
  }
  if (u.protocol === 'data:' || u.protocol === 'blob:' || u.protocol === 'about:') return { allowed: true };
  if (u.origin !== allowedOrigin) return { allowed: false, reason: `허용되지 않은 오리진: ${u.origin}` };
  if (!ALLOWED_PATHS.some((re) => re.test(u.pathname))) return { allowed: false, reason: `허용 목록 밖 경로: ${u.pathname}` };
  return { allowed: true, url: u.toString() };
}

/** 모델이 지정한 이동 대상. 경로만 받는다(절대 URL, 프로토콜 상대 URL, 상위 경로 이동 금지). */
export function resolveNavigation(path: unknown, allowedOrigin: string): string {
  if (typeof path !== 'string' || path.length === 0 || path.length > 300) throw new Error('이동 경로는 1~300자 문자열이어야 합니다');
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\') || path.includes('..')) throw new Error('허용되지 않는 경로 형식입니다');
  const target = new URL(path, allowedOrigin);
  const d = decideRequest(target.toString(), allowedOrigin);
  if (!d.allowed) throw new Error(d.reason ?? '허용되지 않은 경로');
  return target.toString();
}

/** 클릭이 상태를 바꾸는지 판정한다. 판정은 앱이 요소를 직접 읽어 수행하며 모델의 설명을 믿지 않는다. */
export function isStateChangingClick(d: { role: string; name: string; tag: string; formAction: string | null; href: string | null }): boolean {
  if (d.formAction && /\/enroll$/.test(d.formAction)) return true;
  if (/신청|제출|삭제|취소|등록|저장|결제/.test(d.name) && d.role === 'button') return true;
  if (d.tag === 'button' && d.formAction) return true;
  if (d.role === 'button' && /시청|재생/.test(d.name)) return true;
  return false;
}

export function isSensitivePath(url: string): boolean {
  try {
    const p = new URL(url).pathname;
    return SENSITIVE_PATHS.some((re) => re.test(p));
  } catch {
    return true;
  }
}

/**
 * 로그인 승인 지문. 같은 로그인 화면이면 쿼리(`expired=1` 등)가 달라도 대상은 같다.
 * 경로가 로그인 화면을 벗어나면 지문이 달라져 기존 승인을 무효화한다.
 */
export function loginApprovalFingerprint(url: string): string {
  try {
    return `${new URL(url).pathname}|login`;
  } catch {
    return '|login';
  }
}
