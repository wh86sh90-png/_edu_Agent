import { ApiBudget } from '../net/apiBudget';
import { isApiVendorAllowed } from '../live/apiGate';

/** M2 전용 상한. 실제 호출 게이트와 분리해 설계에만 반영한다. */
export const M2_BUDGET_LIMITS = { maxRequests: 120, maxCatalogRequests: 0, maxCostUsd: 0.2 } as const;
export const M2_BUDGET_FILE = 'api-budget.m2-openai.json';
export const M1_BUDGET_FILE = 'api-budget.m1-openai.json';

/**
 * M2 실제 실행 게이트. 기본값은 닫힘.
 * 사용자가 비용·요청 수를 따로 승인한 뒤에만 환경변수로 연다.
 * 에이전트, 테스트, CI, 일반 앱 화면은 이 값을 설정하지 않는다.
 * M1 게이트(`AI_LAB_ALLOW_M1_LIVE`)와 값을 공유하지 않는다.
 */
export const M2_LIVE_ENV = 'AI_LAB_ALLOW_M2_LIVE';
export const M2_LIVE_VALUE = 'USER_APPROVED_COST';
export const M2_LIVE_MODEL = 'gpt-6-luna';
export const M2_LIVE_MAX_OUTPUT_TOKENS = 400;

export function isM2LiveAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[M2_LIVE_ENV] === M2_LIVE_VALUE;
}

/** OpenAI 비용 게이트와 M2 전용 게이트가 모두 정확할 때만 유료 호출을 연다. */
export function isM2PaidCallAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return isM2LiveAllowed(env) && isApiVendorAllowed('openai', env);
}

export function createM2Budget(file: string, maxRunRequests: number | null = null): ApiBudget {
  return new ApiBudget(file, { ...M2_BUDGET_LIMITS }, maxRunRequests);
}

export async function reserveM2Inference(): Promise<never> {
  throw new Error('M2 실제 API 호출 게이트가 잠겨 있습니다.');
}
