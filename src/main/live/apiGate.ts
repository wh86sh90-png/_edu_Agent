/**
 * 공식 API Key 경로 전용 게이트. 구독 OAuth 게이트(live/gate.ts)와 완전히 분리한다.
 * 형식: AI_LAB_ALLOW_API=USER_APPROVED_COST:<공급사>[,<공급사>...]  예) USER_APPROVED_COST:openai,anthropic,gemini
 * 값이 조금이라도 다르거나 모르는 이름이 하나라도 있으면 전부 닫힌다. 기본값은 닫힘.
 * 이 값은 사용자가 비용을 승인한 뒤 직접 설정한다. 에이전트·테스트 코드·CI 는 설정하지 않는다.
 * 환경변수에는 승인 표시만 넣는다. API Key 는 넣지 않는다.
 */
export const API_GATE_ENV = 'AI_LAB_ALLOW_API';
export const API_GATE_PREFIX = 'USER_APPROVED_COST:';
export const API_VENDORS = ['openai', 'anthropic', 'gemini'] as const;
export type ApiVendor = (typeof API_VENDORS)[number];
export type ApiVendorId = ApiVendor;

export function allowedApiVendors(env: NodeJS.ProcessEnv = process.env): ReadonlySet<ApiVendor> {
  const raw = env[API_GATE_ENV];
  if (typeof raw !== 'string' || !raw.startsWith(API_GATE_PREFIX)) return new Set();
  const names = raw.slice(API_GATE_PREFIX.length).split(',');
  if (names.length === 0 || names.some((n) => !(API_VENDORS as readonly string[]).includes(n))) return new Set();
  return new Set(names as ApiVendor[]);
}

export function isApiVendorAllowed(vendor: ApiVendor, env: NodeJS.ProcessEnv = process.env): boolean {
  return allowedApiVendors(env).has(vendor);
}

export class ApiGateClosedError extends Error {
  constructor(vendor: string) {
    super(`공식 API 호출이 잠겨 있습니다(${vendor}). 비용 승인과 게이트 설정(${API_GATE_ENV}) 전에는 모의 서버만 허용됩니다.`);
    this.name = 'ApiGateClosedError';
  }
}
