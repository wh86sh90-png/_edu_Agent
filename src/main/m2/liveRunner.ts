import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { M2EducationAgentRuntime } from './agent/runtime';
import { createM2LiveBinding } from './agent/live';
import { M2AppBrowserRuntime } from './browser/appRuntime';
import { isM2PaidCallAllowed, M2_BUDGET_FILE } from './budget';
import {
  assertLiveAllowed,
  assertPlanBudget,
  assertSingleScenario,
  M2_SCENARIO_PLAN,
  scenarioLimits,
  type M2FirstLiveScenarioId,
} from './livePlan';
import { writeM2LiveReport, type BudgetDelta, type M2LiveReport, type M2LiveVerdict } from './liveReport';
import { M2Runtime } from './runtime';
import { JsonEducationRepository } from './jsonRepository';
import { seedEducation } from './seed';

export interface M2LiveRunOptions {
  live: boolean;
  scenario: string;
  workDir: string;
  outDir: string;
  platform?: string;
  env?: NodeJS.ProcessEnv;
  loadKey?: () => Promise<string | null>;
  preserveFiles?: string[];
}

interface BudgetSnap {
  requests: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  missing: boolean;
}

function readBudget(path: string): BudgetSnap {
  if (!existsSync(path)) return { requests: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, missing: true };
  const p = JSON.parse(readFileSync(path, 'utf8')) as { requests: number; costMicroUsd: number; inputTokens: number; outputTokens: number };
  return { requests: p.requests, costUsd: p.costMicroUsd / 1_000_000, inputTokens: p.inputTokens, outputTokens: p.outputTokens, missing: false };
}

function ledgerPath(outDir: string): string {
  return join(outDir, 'ledger.json');
}

function readLedger(outDir: string): { running: string | null; done: string[] } {
  const path = ledgerPath(outDir);
  if (!existsSync(path)) return { running: null, done: [] };
  return JSON.parse(readFileSync(path, 'utf8')) as { running: string | null; done: string[] };
}

function writeLedger(outDir: string, ledger: { running: string | null; done: string[] }): void {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(ledgerPath(outDir), `${JSON.stringify(ledger, null, 2)}\n`, { mode: 0o600 });
}

function judge(id: M2FirstLiveScenarioId, answer: { status: string; evidence: { topics: Array<{ title: string; progressLabel: string }>; courses: Array<{ externalCourseId: string; linkedCourseId: string | null; browserProgressLabel: string | null }>; lookupIds: string[]; source: string; officialRecordsUnchanged: boolean } | null; toolsUsed: string[] }): { verdict: M2LiveVerdict; summary: string } {
  const evidence = answer.evidence;
  if (answer.status !== 'SUCCEEDED' || !evidence) return { verdict: 'FAIL', summary: '앱이 다시 읽은 성공 근거가 없습니다' };
  if (!evidence.officialRecordsUnchanged) return { verdict: 'FAIL', summary: '조회가 공식 실적을 바꿨습니다' };
  if (id === 'L1') {
    const ok = answer.toolsUsed.includes('read_own_status') && evidence.topics.some((t) => t.title === '개인정보 보호 교육' && t.progressLabel === '미확인');
    return ok ? { verdict: 'PASS', summary: '본인 필수교육 현황과 미확인 진도를 다시 읽었습니다' } : { verdict: 'FAIL', summary: '본인 현황 근거가 없습니다' };
  }
  if (id === 'L2') {
    const ok = evidence.lookupIds.length > 0 && evidence.source === 'mock' && evidence.courses.some((c) => c.externalCourseId === 'P-201' && c.linkedCourseId === 'course-portal-a-p201-2026');
    return ok ? { verdict: 'PASS', summary: '검색 근거와 P-201 연결을 확인했습니다' } : { verdict: 'FAIL', summary: '검색 연결 근거가 없습니다' };
  }
  if (id === 'L3') {
    const ok = evidence.lookupIds.length > 0 && evidence.source === 'mock' && evidence.courses.some((c) => c.browserProgressLabel === '미확인');
    return ok ? { verdict: 'PASS', summary: '학습방 진도 미확인 근거를 확인했습니다' } : { verdict: 'FAIL', summary: '학습방 조회 근거가 없습니다' };
  }
  const linked = evidence.courses.some((c) => c.externalCourseId === 'P-201' && c.linkedCourseId === 'course-portal-a-p201-2026');
  const status = evidence.topics.some((t) => t.title === '개인정보 보호 교육');
  const ok = linked && status && evidence.lookupIds.length >= 2;
  return ok ? { verdict: 'PASS', summary: '현황과 검색·학습방 조회를 연결했습니다' } : { verdict: 'FAIL', summary: '연결 근거가 부족합니다' };
}

export async function runM2LiveScenario(opts: M2LiveRunOptions): Promise<M2LiveReport> {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const scenario = assertSingleScenario(opts.scenario);
  assertLiveAllowed({ live: opts.live, platform, env, scenario });
  if (opts.live && !isM2PaidCallAllowed(env)) throw new Error('M2 유료 호출 게이트가 닫혀 있습니다.');

  mkdirSync(opts.outDir, { recursive: true });
  const ledger = readLedger(opts.outDir);
  if (ledger.running) throw new Error('이미 실행 중인 시나리오가 있습니다');
  if (ledger.done.includes(scenario)) throw new Error(`시나리오 ${scenario} 는 이미 끝나 다시 실행하지 않습니다`);
  writeLedger(opts.outDir, { running: scenario, done: ledger.done });

  const preserved = (opts.preserveFiles ?? []).map((path) => ({ path, before: existsSync(path) ? readFileSync(path) : null }));
  const budgetFile = join(opts.workDir, 'lab', M2_BUDGET_FILE);
  const before = readBudget(budgetFile);
  assertPlanBudget(before);

  const limits = scenarioLimits(scenario);
  const runtime = new M2Runtime(opts.workDir, budgetFile, limits.maxModelCalls);
  const browser = new M2AppBrowserRuntime(runtime.service, opts.workDir, { headless: true, allowMockPasswordEntry: true });
  const liveBinding = opts.live
    ? createM2LiveBinding({ budget: runtime.apiBudget, loadKey: opts.loadKey ?? (async () => null), isOpen: () => isM2PaidCallAllowed(env) })
    : undefined;
  const agent = new M2EducationAgentRuntime(runtime.service, browser, liveBinding, limits);
  const plan = M2_SCENARIO_PLAN[scenario];
  let report: M2LiveReport;
  try {
    const learner = await runtime.service.login(11, 'learner1', 'mock-learner-pass');
    if (plan.needsBrowser && plan.institutionId) {
      await browser.launch(learner.sessionId, 11, plan.institutionId);
      await browser.beginLogin(learner.sessionId, 11);
      await browser.mockLogin(learner.sessionId, 11);
    }
    const answer = await agent.ask(learner.sessionId, 11, plan.request);
    const judged = judge(scenario, answer);
    const after = readBudget(budgetFile);
    const requestDelta = after.requests - before.requests;
    const costDelta = after.costUsd - before.costUsd;
    const paid = opts.live ? answer.paidCalls : 0;
    const delta: BudgetDelta = {
      requestsBefore: before.requests,
      requestsAfter: after.requests,
      requestDelta,
      costBefore: before.costUsd,
      costAfter: after.costUsd,
      costDelta,
      inputTokensBefore: before.inputTokens,
      inputTokensAfter: after.inputTokens,
      outputTokensBefore: before.outputTokens,
      outputTokensAfter: after.outputTokens,
      matchesReport: opts.live ? requestDelta === paid : requestDelta === 0 && paid === 0,
    };
    const stored = await new JsonEducationRepository(join(opts.workDir, 'm2', 'education.json'), () => seedEducation()).load();
    if (stored.schemaVersion !== 3) judged.verdict = 'FAIL';
    report = {
      scenario,
      mode: opts.live ? 'live' : 'mock',
      verdict: delta.matchesReport ? judged.verdict : 'FAIL',
      requests: opts.live ? requestDelta : 0,
      inputTokens: after.inputTokens - before.inputTokens,
      outputTokens: after.outputTokens - before.outputTokens,
      costUsd: opts.live ? costDelta : 0,
      modelCalls: answer.modelCalls,
      toolCalls: answer.toolCalls,
      toolsUsed: answer.toolsUsed,
      evidenceSummary: judged.summary,
      failureReason: answer.failureReason,
      gateClosedAfter: !isM2PaidCallAllowed(env),
      budgetDelta: delta,
      paidCalls: paid,
    };
    for (const file of preserved) {
      const after = existsSync(file.path) ? readFileSync(file.path) : null;
      if ((file.before === null) !== (after === null) || (file.before && after && !file.before.equals(after))) {
        report.verdict = 'FAIL';
        report.evidenceSummary = '보존해야 할 예산 또는 이력 파일이 바뀌었습니다';
      }
    }
    writeM2LiveReport(opts.outDir, report);
    writeLedger(opts.outDir, { running: null, done: [...ledger.done, scenario] });
    return report;
  } catch (e) {
    writeLedger(opts.outDir, { running: null, done: ledger.done });
    throw e;
  } finally {
    agent.clear(11);
    await browser.stopAll().catch(() => undefined);
  }
}
