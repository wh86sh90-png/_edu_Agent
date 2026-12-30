import { ApiBudget } from '../net/apiBudget';

/** M2 전용 상한. 실제 호출 게이트와 분리해 설계에만 반영한다. */
export const M2_BUDGET_LIMITS = { maxRequests: 120, maxCatalogRequests: 0, maxCostUsd: 0.2 } as const;
export const M2_BUDGET_FILE = 'api-budget.m2-openai.json';
export const M1_BUDGET_FILE = 'api-budget.m1-openai.json';

/** M2 실제 실행 게이트. 환경변수가 있어도 M2-1에서는 열리지 않는다. */
export function isM2LiveAllowed(): boolean {
  return false;
}

export function createM2Budget(file: string): ApiBudget {
  return new ApiBudget(file, { ...M2_BUDGET_LIMITS });
}

export async function reserveM2Inference(): Promise<never> {
  throw new Error('M2 실제 API 호출 게이트가 잠겨 있습니다.');
}
