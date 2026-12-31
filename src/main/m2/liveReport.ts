import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type M2LiveVerdict = 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT TESTED';

export interface BudgetDelta {
  requestsBefore: number;
  requestsAfter: number;
  requestDelta: number;
  costBefore: number;
  costAfter: number;
  costDelta: number;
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

export function emptyBudgetDelta(): BudgetDelta {
  return {
    requestsBefore: 0,
    requestsAfter: 0,
    requestDelta: 0,
    costBefore: 0,
    costAfter: 0,
    costDelta: 0,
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
    electronExited: true,
    gateClosedAfter: true,
    m1BudgetUnchanged: true,
    m2BudgetAccumulated: false,
    budgetDelta: emptyBudgetDelta(),
    paidCalls: 0,
  };
}

export function writeM2LiveReport(dir: string, report: M2LiveReport, fileStem?: string): { jsonPath: string; mdPath: string } {
  mkdirSync(dir, { recursive: true });
  const safe: M2LiveReport = {
    ...report,
    evidenceSummary: redactReportText(report.evidenceSummary),
    failureReason: report.failureReason ? redactReportText(report.failureReason) : null,
  };
  const stem = fileStem ?? `${safe.scenario}-${safe.mode}`;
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
    `- 비용: $${safe.costUsd.toFixed(6)}`,
    `- 모델 호출: ${safe.modelCalls}`,
    `- 도구 호출: ${safe.toolCalls}`,
    `- 도구: ${safe.toolsUsed.join(', ') || '없음'}`,
    `- 근거: ${safe.evidenceSummary}`,
    `- 실패 사유: ${safe.failureReason ?? '없음'}`,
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
  return { jsonPath, mdPath };
}
