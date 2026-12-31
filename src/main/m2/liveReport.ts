import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { safeCode, safeParam, safeRequestId } from '../core/errors';
import type { ProviderError } from '../providers/types';

export type M2LiveVerdict = 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT TESTED';

export interface M2LiveApiError {
  status?: number;
  code?: string;
  param?: string;
  requestId?: string;
  detail?: string;
  message: string;
}

export interface BudgetDelta {
  requestsBefore: number;
  requestsAfter: number;
  requestDelta: number;
  costBefore: number;
  costAfter: number;
  costDelta: number;
  /** 정산된 비용만의 증가분(예약 잔액 제외) */
  settledCostBefore: number;
  settledCostAfter: number;
  settledCostDelta: number;
  unsettledCountBefore: number;
  unsettledCountAfter: number;
  /** 아직 정산되지 않은 예약 비용 합(USD) */
  unsettledReservedUsdBefore: number;
  unsettledReservedUsdAfter: number;
  unsettledReservedDeltaUsd: number;
  inputTokensBefore: number;
  inputTokensAfter: number;
  outputTokensBefore: number;
  outputTokensAfter: number;
  matchesReport: boolean;
}

export interface M2LiveReport {
  scenario: string;
  mode: 'mock' | 'live';
  verdict: M2LiveVerdict;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  modelCalls: number;
  toolCalls: number;
  toolsUsed: string[];
  evidenceSummary: string;
  failureReason: string | null;
  apiError: M2LiveApiError | null;
  electronExited: boolean;
  gateClosedAfter: boolean;
  m1BudgetUnchanged: boolean;
  m2BudgetAccumulated: boolean;
  budgetDelta: BudgetDelta;
  paidCalls: number;
}

const SECRETISH = /(sk-[A-Za-z0-9_-]{8,}|mock-portal-pass-|mock-learner-pass|Bearer\s+\S+)/gi;

export function redactReportText(text: string): string {
  return text.replace(SECRETISH, '[숨김]');
}

export function m2LiveApiErrorFromProvider(error: ProviderError): M2LiveApiError {
  return {
    ...(error.status !== undefined ? { status: error.status } : {}),
    ...(safeCode(error.code) ? { code: safeCode(error.code) } : {}),
    ...(safeParam(error.param) ? { param: safeParam(error.param) } : {}),
    ...(safeRequestId(error.requestId) ? { requestId: safeRequestId(error.requestId) } : {}),
    ...(error.detail ? { detail: redactReportText(error.detail) } : {}),
    message: redactReportText(error.message),
  };
}

export function reservedMicroUsd(reservations: Record<string, number> | undefined): number {
  if (!reservations) return 0;
  return Object.values(reservations).reduce((sum, micro) => sum + micro, 0);
}

export function settledCostUsd(costMicroUsd: number, reservations: Record<string, number> | undefined): number {
  return Math.max(0, costMicroUsd - reservedMicroUsd(reservations)) / 1_000_000;
}

export function emptyBudgetDelta(): BudgetDelta {
  return {
    requestsBefore: 0,
    requestsAfter: 0,
    requestDelta: 0,
    costBefore: 0,
    costAfter: 0,
    costDelta: 0,
    settledCostBefore: 0,
    settledCostAfter: 0,
    settledCostDelta: 0,
    unsettledCountBefore: 0,
    unsettledCountAfter: 0,
    unsettledReservedUsdBefore: 0,
    unsettledReservedUsdAfter: 0,
    unsettledReservedDeltaUsd: 0,
    inputTokensBefore: 0,
    inputTokensAfter: 0,
    outputTokensBefore: 0,
    outputTokensAfter: 0,
    matchesReport: true,
  };
}

export function blockedM2LiveReport(input: {
  scenario: string;
  mode: 'mock' | 'live';
  reason: string;
  verdict?: M2LiveVerdict;
}): M2LiveReport {
  return {
    scenario: input.scenario || 'unknown',
    mode: input.mode,
    verdict: input.verdict ?? 'BLOCKED',
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    modelCalls: 0,
    toolCalls: 0,
    toolsUsed: [],
    evidenceSummary: input.reason,
    failureReason: input.reason,
    apiError: null,
    electronExited: true,
    gateClosedAfter: true,
    m1BudgetUnchanged: true,
    m2BudgetAccumulated: false,
    budgetDelta: emptyBudgetDelta(),
    paidCalls: 0,
  };
}

function redactApiError(error: M2LiveApiError | null): M2LiveApiError | null {
  if (!error) return null;
  return {
    ...error,
    message: redactReportText(error.message),
    ...(error.detail ? { detail: redactReportText(error.detail) } : {}),
  };
}

/** 이전 최신 보고서가 있으면 attempt-N 으로 보존한 뒤 최신 파일을 덮어쓴다. */
function preserveLatestAttempt(dir: string, stem: string): string | null {
  const latestJson = join(dir, `${stem}.json`);
  if (!existsSync(latestJson)) return null;
  let n = 1;
  while (existsSync(join(dir, `${stem}-attempt-${n}.json`))) n += 1;
  const attemptStem = `${stem}-attempt-${n}`;
  copyFileSync(latestJson, join(dir, `${attemptStem}.json`));
  const latestMd = join(dir, `${stem}.md`);
  const attemptMd = join(dir, `${attemptStem}.md`);
  if (existsSync(latestMd)) copyFileSync(latestMd, attemptMd);
  return attemptStem;
}

export function writeM2LiveReport(dir: string, report: M2LiveReport, fileStem?: string): {
  jsonPath: string;
  mdPath: string;
  preservedAttemptStem: string | null;
} {
  mkdirSync(dir, { recursive: true });
  const safe: M2LiveReport = {
    ...report,
    evidenceSummary: redactReportText(report.evidenceSummary),
    failureReason: report.failureReason ? redactReportText(report.failureReason) : null,
    apiError: redactApiError(report.apiError),
  };
  const stem = fileStem ?? `${safe.scenario}-${safe.mode}`;
  const preservedAttemptStem = preserveLatestAttempt(dir, stem);
  const jsonPath = join(dir, `${stem}.json`);
  const mdPath = join(dir, `${stem}.md`);
  writeFileSync(jsonPath, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 });
  const md = [
    `# M2 LIVE ${safe.scenario} ${safe.mode}`,
    '',
    `- 판정: ${safe.verdict}`,
    `- 실제 요청 수: ${safe.requests}`,
    `- 입력 토큰: ${safe.inputTokens}`,
    `- 출력 토큰: ${safe.outputTokens}`,
    `- 비용(누적 차이, 정산+예약): $${safe.costUsd.toFixed(6)}`,
    `- 정산된 비용 차이: $${safe.budgetDelta.settledCostDelta.toFixed(6)}`,
    `- 미정산 예약 잔액(종료 시점): $${safe.budgetDelta.unsettledReservedUsdAfter.toFixed(6)} (건수 ${safe.budgetDelta.unsettledCountAfter})`,
    `- 모델 호출: ${safe.modelCalls}`,
    `- 도구 호출: ${safe.toolCalls}`,
    `- 도구: ${safe.toolsUsed.join(', ') || '없음'}`,
    `- 근거: ${safe.evidenceSummary}`,
    `- 실패 사유: ${safe.failureReason ?? '없음'}`,
    ...(safe.apiError
      ? [
        `- API HTTP: ${safe.apiError.status ?? '없음'}`,
        `- API 코드: ${safe.apiError.code ?? '없음'}`,
        `- API param: ${safe.apiError.param ?? '없음'}`,
        `- API 요청 ID: ${safe.apiError.requestId ?? '없음'}`,
        `- API 상세: ${safe.apiError.detail ?? '없음'}`,
      ]
      : []),
    `- Electron 종료: ${safe.electronExited ? '예' : '아니오'}`,
    `- 종료 후 게이트 닫힘: ${safe.gateClosedAfter ? '예' : '아니오'}`,
    `- M1 예산 불변: ${safe.m1BudgetUnchanged ? '예' : '아니오'}`,
    `- M2 예산 누적: ${safe.m2BudgetAccumulated ? '예' : '아니오'}`,
    `- 예산 요청 차이: ${safe.budgetDelta.requestDelta}`,
    `- 예산 비용 차이: $${safe.budgetDelta.costDelta.toFixed(6)}`,
    `- 보고서와 예산 차이 일치: ${safe.budgetDelta.matchesReport ? '예' : '아니오'}`,
    '',
  ].join('\n');
  writeFileSync(mdPath, md, { mode: 0o600 });
  return { jsonPath, mdPath, preservedAttemptStem };
}