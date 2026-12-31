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
  gateClosedAfter: boolean;
  budgetDelta: BudgetDelta;
  paidCalls: number;
}

const SECRETISH = /(sk-[A-Za-z0-9_-]{8,}|mock-portal-pass-|mock-learner-pass|Bearer\s+\S+)/gi;

export function redactReportText(text: string): string {
  return text.replace(SECRETISH, '[숨김]');
}

export function writeM2LiveReport(dir: string, report: M2LiveReport): { jsonPath: string; mdPath: string } {
  mkdirSync(dir, { recursive: true });
  const safe: M2LiveReport = {
    ...report,
    evidenceSummary: redactReportText(report.evidenceSummary),
    failureReason: report.failureReason ? redactReportText(report.failureReason) : null,
  };
  const jsonPath = join(dir, `${safe.scenario}-${safe.mode}.json`);
  const mdPath = join(dir, `${safe.scenario}-${safe.mode}.md`);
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
    `- 종료 후 게이트 닫힘: ${safe.gateClosedAfter ? '예' : '아니오'}`,
    `- 예산 요청 차이: ${safe.budgetDelta.requestDelta}`,
    `- 예산 비용 차이: $${safe.budgetDelta.costDelta.toFixed(6)}`,
    `- 보고서와 예산 차이 일치: ${safe.budgetDelta.matchesReport ? '예' : '아니오'}`,
    '',
  ].join('\n');
  writeFileSync(mdPath, md, { mode: 0o600 });
  return { jsonPath, mdPath };
}
