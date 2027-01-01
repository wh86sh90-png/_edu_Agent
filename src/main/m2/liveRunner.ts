import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { M2EducationAgentRuntime } from './agent/runtime';
import { createM2LiveBinding, probeM2PaidPathClosed } from './agent/live';
import { M2AppBrowserRuntime } from './browser/appRuntime';
import { createM2Budget, M2_BUDGET_FILE } from './budget';
import {
  assertCurrentLiveScenario,
  assertL1LivePassedForL2,
  assertLiveAllowed,
  assertM2PaidPath,
  assertPlanBudget,
  assertPriorLivePassedForL3,
  assertSingleScenario,
  liveL3ClassroomLookups,
  liveL3EvidenceOk,
  liveNoNewUnsettled,
  mockL3ExpectedClassroomProgress,
  livePassAllowed,
  liveReservationsPreserved,
  liveRerunApproved,
  M2_L1_LIVE_PASS_ENV,
  M2_L1_LIVE_PASS_VALUE,
  M2_L2_LIVE_PASS_ENV,
  M2_L2_LIVE_PASS_VALUE,
  M2_SCENARIO_PLAN,
  scenarioLimits,
  type M2FirstLiveScenarioId,
} from './livePlan';
import {
  blockedM2LiveReport,
  l3VerificationFields,
  reservedMicroUsd,
  settledCostUsd,
  writeM2LiveReport,
  type BudgetDelta,
  type M2LiveApiError,
  type M2LiveReport,
  type M2LiveVerdict,
} from './liveReport';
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
  m1BudgetPath?: string;
  m2BudgetPath?: string;
  openAiBaseUrl?: string;
  liveLedgerPath?: string;
  /** 시험 전용. 실행 후 예산 파일을 바꿔 L3 예약 불변 판정을 검증한다. */
  mutateBudgetAfterRunForTest?: (budgetFile: string) => void;
  /** 시험 전용. MOCK 학습방 진도를 바꾼다. LIVE 경로에서는 무시한다. */
  mockClassroomProgressForTest?: { courseId: string; progressPercent: number | null };
}

interface BudgetSnap {
  requests: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  unsettled: number;
  unsettledReservedUsd: number;
  settledCostUsd: number;
  reservations: Record<string, number>;
  missing: boolean;
}

function budgetDeltaOf(before: BudgetSnap, after: BudgetSnap, matchesReport: boolean): BudgetDelta {
  return {
    requestsBefore: before.requests,
    requestsAfter: after.requests,
    requestDelta: after.requests - before.requests,
    costBefore: before.costUsd,
    costAfter: after.costUsd,
    costDelta: after.costUsd - before.costUsd,
    settledCostBefore: before.settledCostUsd,
    settledCostAfter: after.settledCostUsd,
    settledCostDelta: after.settledCostUsd - before.settledCostUsd,
    unsettledCountBefore: before.unsettled,
    unsettledCountAfter: after.unsettled,
    unsettledReservedUsdBefore: before.unsettledReservedUsd,
    unsettledReservedUsdAfter: after.unsettledReservedUsd,
    unsettledReservedDeltaUsd: after.unsettledReservedUsd - before.unsettledReservedUsd,
    inputTokensBefore: before.inputTokens,
    inputTokensAfter: after.inputTokens,
    outputTokensBefore: before.outputTokens,
    outputTokensAfter: after.outputTokens,
    matchesReport,
  };
}

interface ModeLedger {
  running: string | null;
  done: string[];
  lastVerdict?: Record<string, string>;
}

function readJsonIfExists(path: string): { scenario?: string; mode?: string; verdict?: string } | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as { scenario?: string; mode?: string; verdict?: string };
  } catch {
    return null;
  }
}

function readBudget(path: string): BudgetSnap {
  const empty: BudgetSnap = {
    requests: 0,
    costUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
    unsettled: 0,
    unsettledReservedUsd: 0,
    settledCostUsd: 0,
    reservations: {},
    missing: true,
  };
  if (!existsSync(path)) return empty;
  const p = JSON.parse(readFileSync(path, 'utf8')) as {
    requests: number;
    costMicroUsd: number;
    inputTokens: number;
    outputTokens: number;
    unsettled?: number;
    reservations?: Record<string, number>;
  };
  const reservedMicro = reservedMicroUsd(p.reservations);
  return {
    requests: p.requests,
    costUsd: p.costMicroUsd / 1_000_000,
    inputTokens: p.inputTokens,
    outputTokens: p.outputTokens,
    unsettled: p.unsettled ?? 0,
    unsettledReservedUsd: reservedMicro / 1_000_000,
    settledCostUsd: settledCostUsd(p.costMicroUsd, p.reservations),
    reservations: { ...(p.reservations ?? {}) },
    missing: false,
  };
}

function ledgerPath(opts: M2LiveRunOptions, mode: 'mock' | 'live'): string {
  if (mode === 'live') return opts.liveLedgerPath ?? join(opts.workDir, 'lab', 'm2-live-run-ledger.json');
  return join(opts.outDir, 'ledger-mock.json');
}

function readLedger(opts: M2LiveRunOptions, mode: 'mock' | 'live'): ModeLedger {
  const path = ledgerPath(opts, mode);
  if (!existsSync(path)) return { running: null, done: [] };
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as ModeLedger;
  return { running: parsed.running ?? null, done: parsed.done ?? [], lastVerdict: parsed.lastVerdict };
}

function writeLedger(opts: M2LiveRunOptions, mode: 'mock' | 'live', ledger: ModeLedger): void {
  const path = ledgerPath(opts, mode);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(ledger, null, 2)}\n`, { mode: 0o600 });
}

function acquireLiveLock(opts: M2LiveRunOptions): string {
  const lock = `${ledgerPath(opts, 'live')}.lock`;
  mkdirSync(dirname(lock), { recursive: true });
  try {
    closeSync(openSync(lock, 'wx'));
  } catch {
    throw new Error('이미 실행 중인 시나리오가 있습니다');
  }
  return lock;
}

function releaseLiveLock(lock: string | null): void {
  if (!lock) return;
  try { unlinkSync(lock); } catch { /* 잠금 파일이 없어도 보고는 남긴다 */ }
}

function budgetMatches(after: BudgetSnap, report: M2LiveReport, live: boolean): boolean {
  const delta = report.budgetDelta;
  const requestsOk = after.requests === delta.requestsAfter && delta.requestDelta === after.requests - delta.requestsBefore;
  const tokensOk = after.inputTokens === delta.inputTokensAfter
    && after.outputTokens === delta.outputTokensAfter
    && report.inputTokens === delta.inputTokensAfter - delta.inputTokensBefore
    && report.outputTokens === delta.outputTokensAfter - delta.outputTokensBefore;
  const costOk = Math.round(after.costUsd * 1_000_000) === Math.round(delta.costAfter * 1_000_000)
    && Math.round(delta.costDelta * 1_000_000) === Math.round((delta.costAfter - delta.costBefore) * 1_000_000);
  const reportOk = live
    ? report.requests === delta.requestDelta && Math.round(report.costUsd * 1_000_000) === Math.round(delta.costDelta * 1_000_000)
    : report.requests === 0 && report.costUsd === 0 && delta.requestDelta === 0;
  return requestsOk && tokensOk && costOk && reportOk;
}

function snap(path: string | undefined): Buffer | null | undefined {
  if (!path) return undefined;
  return existsSync(path) ? readFileSync(path) : null;
}

function sameSnap(path: string | undefined, before: Buffer | null | undefined): boolean {
  if (!path || before === undefined) return true;
  const after = existsSync(path) ? readFileSync(path) : null;
  if (before === null) return after === null;
  return after !== null && before.equals(after);
}

function judge(
  id: M2FirstLiveScenarioId,
  answer: { status: string; evidence: { topics: Array<{ title: string; progressLabel: string }>; courses: Array<{ externalCourseId: string; linkedCourseId: string | null; browserProgressPercent?: number | null; browserProgressLabel: string | null }>; lookupIds: string[]; source: string; officialRecordsUnchanged: boolean } | null; toolsUsed: string[] },
  expectedProgress?: Record<string, number | null>,
): { verdict: M2LiveVerdict; summary: string } {
  const evidence = answer.evidence;
  if (answer.status !== 'SUCCEEDED' || !evidence) return { verdict: 'FAIL', summary: '앱이 다시 읽은 성공 근거가 없습니다' };
  if (!evidence.officialRecordsUnchanged) return { verdict: 'FAIL', summary: '조회가 공식 실적을 바꿨습니다' };
  if (id === 'L1') {
    const ok = answer.toolsUsed.includes('read_own_status') && evidence.topics.some((t) => t.title === '개인정보 보호 교육' && t.progressLabel === '미확인');
    return ok ? { verdict: 'PASS', summary: '본인 필수교육 현황과 미확인 진도를 다시 읽었습니다' } : { verdict: 'FAIL', summary: '본인 현황 근거가 없습니다' };
  }
  if (id === 'L2') {
    const ok = answer.toolsUsed.includes('search_recognized_courses')
      && evidence.lookupIds.length > 0
      && evidence.source === 'mock'
      && evidence.courses.some((c) => c.externalCourseId === 'P-201' && c.linkedCourseId === 'course-portal-a-p201-2026');
    return ok ? { verdict: 'PASS', summary: '검색 근거와 P-201 연결을 확인했습니다' } : { verdict: 'FAIL', summary: '검색 연결 근거가 없습니다' };
  }
  if (id === 'L3') {
    const ok = liveL3EvidenceOk({
      toolsUsed: answer.toolsUsed,
      lookupIds: evidence.lookupIds,
      source: evidence.source,
      officialRecordsUnchanged: evidence.officialRecordsUnchanged,
      courses: evidence.courses,
      expectedProgress: expectedProgress ?? mockL3ExpectedClassroomProgress(),
    });
    return ok ? { verdict: 'PASS', summary: '학습방 진도를 확인했습니다. 미확인과 확인된 0%를 구분하고 공식 실적은 유지했습니다' } : { verdict: 'FAIL', summary: '학습방 조회 근거가 없거나 조회 진도가 모의 기관 기대값과 맞지 않습니다' };
  }
  const linked = evidence.courses.some((c) => c.externalCourseId === 'P-201' && c.linkedCourseId === 'course-portal-a-p201-2026');
  const status = evidence.topics.some((t) => t.title === '개인정보 보호 교육');
  const ok = linked && status && evidence.lookupIds.length >= 2;
  return ok ? { verdict: 'PASS', summary: '현황과 검색·학습방 조회를 연결했습니다' } : { verdict: 'FAIL', summary: '연결 근거가 부족합니다' };
}

async function finishBlocked(opts: M2LiveRunOptions, mode: 'mock' | 'live', reason: string, verdict: M2LiveVerdict = 'BLOCKED'): Promise<never> {
  const report = blockedM2LiveReport({ scenario: opts.scenario, mode, reason, verdict });
  const gateClosedAfter = await probeM2PaidPathClosed(createM2Budget(join(opts.workDir, 'lab', 'gate-probe-budget.json')));
  report.gateClosedAfter = gateClosedAfter;
  writeM2LiveReport(opts.outDir, report, `${report.scenario}-${mode}-refused`);
  throw new Error(reason);
}

export async function runM2LiveScenario(opts: M2LiveRunOptions): Promise<M2LiveReport> {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const mode = opts.live ? 'live' : 'mock';
  mkdirSync(opts.outDir, { recursive: true });

  let scenario: M2FirstLiveScenarioId;
  try {
    scenario = assertSingleScenario(opts.scenario);
    if (opts.live) scenario = assertCurrentLiveScenario(scenario);
    if (opts.live && platform !== 'darwin') {
      throw new Error('LIVE 통합 시험은 MacBook 에서만 실행합니다. 이 환경에서는 모의 실행만 허용됩니다.');
    }
    const previewLedger = readLedger(opts, mode);
    const priorReports = [
      readJsonIfExists(join(opts.outDir, 'L1-live.json')),
      readJsonIfExists(join(opts.workDir, 'reports', 'm2-live', 'L1-live.json')),
      readJsonIfExists(join(opts.outDir, 'L2-live.json')),
      readJsonIfExists(join(opts.workDir, 'reports', 'm2-live', 'L2-live.json')),
    ];
    if (opts.live && scenario === 'L2') {
      assertL1LivePassedForL2({
        live: true,
        scenario,
        ledger: previewLedger,
        reports: priorReports,
      });
    }
    if (opts.live && scenario === 'L3') {
      assertPriorLivePassedForL3({
        live: true,
        scenario,
        ledger: previewLedger,
        reports: priorReports,
      });
    }
    const liveGateEnv = opts.live && (scenario === 'L2' || scenario === 'L3')
      ? {
        ...env,
        [M2_L1_LIVE_PASS_ENV]: M2_L1_LIVE_PASS_VALUE,
        ...(scenario === 'L3' ? { [M2_L2_LIVE_PASS_ENV]: M2_L2_LIVE_PASS_VALUE } : {}),
      }
      : env;
    assertLiveAllowed({ live: opts.live, platform, env: liveGateEnv, scenario });
    if (opts.live) assertM2PaidPath({ env: { ...liveGateEnv, AI_LAB_M2_LIVE_SCENARIO: scenario }, platform });
  } catch (e) {
    return finishBlocked(opts, mode, e instanceof Error ? e.message : String(e));
  }

  let liveLock: string | null = null;
  if (opts.live) {
    try {
      liveLock = acquireLiveLock(opts);
    } catch (e) {
      return finishBlocked(opts, mode, e instanceof Error ? e.message : String(e));
    }
  }
  const ledger = readLedger(opts, mode);
  if (ledger.running) {
    releaseLiveLock(liveLock);
    return finishBlocked(opts, mode, '이미 실행 중인 시나리오가 있습니다');
  }
  if (ledger.done.includes(scenario) && !(opts.live && liveRerunApproved(env, scenario))) {
    releaseLiveLock(liveLock);
    return finishBlocked(opts, mode, `시나리오 ${scenario} 는 이미 끝나 다시 실행하지 않습니다`);
  }
  writeLedger(opts, mode, { running: scenario, done: ledger.done });

  const m1Before = snap(opts.m1BudgetPath);
  const realM2Before = snap(opts.m2BudgetPath);
  const budgetFile = opts.m2BudgetPath && opts.live ? opts.m2BudgetPath : join(opts.workDir, 'lab', M2_BUDGET_FILE);
  const before = readBudget(budgetFile);
  try {
    assertPlanBudget(before);
  } catch (e) {
    writeLedger(opts, mode, { running: null, done: ledger.done });
    releaseLiveLock(liveLock);
    return finishBlocked(opts, mode, e instanceof Error ? e.message : String(e), 'FAIL');
  }

  const limits = scenarioLimits(scenario);
  const runtime = new M2Runtime(opts.workDir, budgetFile, limits.maxModelCalls);
  const browser = new M2AppBrowserRuntime(runtime.service, opts.workDir, { headless: true, allowMockPasswordEntry: true });
  const liveEnv = {
    ...env,
    AI_LAB_M2_LIVE_SCENARIO: scenario,
    ...(scenario === 'L2' || scenario === 'L3' ? { [M2_L1_LIVE_PASS_ENV]: M2_L1_LIVE_PASS_VALUE } : {}),
    ...(scenario === 'L3' ? { [M2_L2_LIVE_PASS_ENV]: M2_L2_LIVE_PASS_VALUE } : {}),
  };
  const liveBinding = opts.live
    ? createM2LiveBinding({
      budget: runtime.apiBudget,
      loadKey: opts.loadKey ?? (async () => null),
      env: liveEnv,
      platform,
      ...(opts.openAiBaseUrl ? { baseUrl: opts.openAiBaseUrl } : {}),
    })
    : undefined;
  const agent = new M2EducationAgentRuntime(runtime.service, browser, liveBinding, limits, opts.live ? { env: liveEnv, platform } : undefined);
  const plan = M2_SCENARIO_PLAN[scenario];
  let report: M2LiveReport;
  try {
    const learner = await runtime.service.login(11, 'learner1', 'mock-learner-pass');
    if (plan.needsBrowser && plan.institutionId) {
      await browser.launch(learner.sessionId, 11, plan.institutionId);
      await browser.beginLogin(learner.sessionId, 11);
      await browser.mockLogin(learner.sessionId, 11);
      if (!opts.live && scenario === 'L3' && opts.mockClassroomProgressForTest) {
        browser.setMockProgressForTest(
          plan.institutionId,
          'learner-a',
          opts.mockClassroomProgressForTest.courseId,
          opts.mockClassroomProgressForTest.progressPercent,
        );
      }
    }
    const expectedProgress = mockL3ExpectedClassroomProgress(
      !opts.live && opts.mockClassroomProgressForTest
        ? { [opts.mockClassroomProgressForTest.courseId]: opts.mockClassroomProgressForTest.progressPercent }
        : undefined,
    );
    const answer = await agent.ask(learner.sessionId, 11, plan.request);
    const judged = judge(scenario, answer, expectedProgress);
    opts.mutateBudgetAfterRunForTest?.(budgetFile);
    const after = readBudget(budgetFile);
    const requestDelta = after.requests - before.requests;
    const costDelta = after.costUsd - before.costUsd;
    const paid = opts.live ? answer.paidCalls : 0;
    const delta = budgetDeltaOf(
      before,
      after,
      opts.live ? requestDelta === paid : requestDelta === 0 && paid === 0,
    );
    const stored = await new JsonEducationRepository(join(opts.workDir, 'm2', 'education.json'), () => seedEducation()).load();
    if (stored.schemaVersion !== 3) judged.verdict = 'FAIL';
    const m1BudgetUnchanged = sameSnap(opts.m1BudgetPath, m1Before);
    const mockRealM2Unchanged = !opts.live ? sameSnap(opts.m2BudgetPath, realM2Before) : true;
    const mockBudgetOk = requestDelta === 0 && mockRealM2Unchanged;
    const m2BudgetAccumulated = opts.live
      ? after.requests >= before.requests && after.costUsd >= before.costUsd && requestDelta > 0 && costDelta > 0
      : false;
    const gateClosedAfter = await probeM2PaidPathClosed(createM2Budget(join(opts.workDir, 'lab', 'gate-probe-budget.json')));
    const livePaidOk = !opts.live || livePassAllowed({ paidCalls: paid, modelCalls: answer.modelCalls, scenario });
    if (opts.live && judged.verdict === 'PASS' && !livePaidOk) {
      judged.verdict = 'FAIL';
      judged.summary = paid < 1 ? 'LIVE PASS 는 유료 호출이 1회 이상이어야 합니다' : 'LIVE 호출이 시나리오 상한을 넘었습니다';
    }
    if (opts.live && scenario === 'L2' && judged.verdict === 'PASS' && !liveNoNewUnsettled(delta)) {
      judged.verdict = 'FAIL';
      judged.summary = '신규 미정산 예약이 발생했습니다';
    }
    const l3ReservationsOk = !opts.live || scenario !== 'L3' || liveReservationsPreserved(before.reservations, after.reservations);
    if (opts.live && scenario === 'L3' && judged.verdict === 'PASS' && !l3ReservationsOk) {
      judged.verdict = 'FAIL';
      judged.summary = liveNoNewUnsettled(delta) ? '기존 미정산 예약 ID 또는 금액이 바뀌었습니다' : '신규 미정산 예약이 발생했습니다';
    }
    report = {
      scenario,
      mode,
      verdict: delta.matchesReport && m1BudgetUnchanged && (opts.live ? m2BudgetAccumulated && livePaidOk : mockBudgetOk) && gateClosedAfter && !(opts.live && scenario === 'L2' && !liveNoNewUnsettled(delta)) && l3ReservationsOk ? judged.verdict : 'FAIL',
      requests: opts.live ? requestDelta : 0,
      inputTokens: after.inputTokens - before.inputTokens,
      outputTokens: after.outputTokens - before.outputTokens,
      costUsd: opts.live ? costDelta : 0,
      modelCalls: answer.modelCalls,
      toolCalls: answer.toolCalls,
      toolsUsed: answer.toolsUsed,
      evidenceSummary: judged.summary,
      failureReason: answer.failureReason,
      apiError: (answer.apiError ?? null) as M2LiveApiError | null,
      electronExited: true,
      gateClosedAfter,
      m1BudgetUnchanged,
      m2BudgetAccumulated,
      budgetDelta: delta,
      paidCalls: paid,
      ...(scenario === 'L3'
        ? { classroomLookups: liveL3ClassroomLookups(answer.evidence?.courses, answer.evidence?.source ?? 'mock') }
        : {}),
    };
    if (!m1BudgetUnchanged) report.evidenceSummary = 'M1 예산 파일이 바뀌었습니다';
    if (opts.live && !m2BudgetAccumulated) report.evidenceSummary = 'M2 예산이 누적되지 않았거나 초기화되었습니다';
    if (!opts.live && !mockBudgetOk) report.evidenceSummary = 'MOCK 실행이 실제 M2 누적 예산을 바꿨습니다';
    if (opts.live && scenario === 'L2' && !liveNoNewUnsettled(delta)) {
      report.verdict = 'FAIL';
      report.evidenceSummary = '신규 미정산 예약이 발생했습니다';
    }
    if (opts.live && scenario === 'L3' && !liveReservationsPreserved(before.reservations, after.reservations)) {
      report.verdict = 'FAIL';
      report.evidenceSummary = liveNoNewUnsettled(delta) ? '기존 미정산 예약 ID 또는 금액이 바뀌었습니다' : '신규 미정산 예약이 발생했습니다';
    }
    const finalBudget = readBudget(budgetFile);
    if (!budgetMatches(finalBudget, report, opts.live)) {
      report.verdict = 'FAIL';
      report.evidenceSummary = '최종 예산 파일과 보고서 누적값이 일치하지 않습니다';
      report.budgetDelta.matchesReport = false;
    }
    Object.assign(report, l3VerificationFields({ scenario, mode, verdict: report.verdict }));
    writeM2LiveReport(opts.outDir, report);
    const attempted = opts.live || report.verdict === 'PASS';
    writeLedger(opts, mode, {
      running: null,
      done: attempted ? [...new Set([...ledger.done, scenario])] : ledger.done,
      lastVerdict: attempted ? { ...(ledger.lastVerdict ?? {}), [scenario]: report.verdict } : ledger.lastVerdict,
    });
    return report;
  } catch (e) {
    const after = readBudget(budgetFile);
    const reason = e instanceof Error ? e.message : String(e);
    const gateClosedAfter = await probeM2PaidPathClosed(createM2Budget(join(opts.workDir, 'lab', 'gate-probe-budget.json')));
    report = {
      ...blockedM2LiveReport({ scenario, mode, reason, verdict: 'FAIL' }),
      requests: opts.live ? after.requests - before.requests : 0,
      inputTokens: after.inputTokens - before.inputTokens,
      outputTokens: after.outputTokens - before.outputTokens,
      costUsd: opts.live ? after.costUsd - before.costUsd : 0,
      electronExited: true,
      gateClosedAfter,
      m1BudgetUnchanged: sameSnap(opts.m1BudgetPath, m1Before),
      m2BudgetAccumulated: opts.live ? after.requests >= before.requests && after.costUsd >= before.costUsd && after.requests > before.requests : false,
      budgetDelta: budgetDeltaOf(before, after, true),
      apiError: null,
    };
    const finalBudget = readBudget(budgetFile);
    if (!budgetMatches(finalBudget, report, opts.live)) {
      report.evidenceSummary = '최종 예산 파일과 보고서 누적값이 일치하지 않습니다';
      report.budgetDelta.matchesReport = false;
    }
    Object.assign(report, l3VerificationFields({ scenario, mode, verdict: report.verdict }));
    writeM2LiveReport(opts.outDir, report);
    writeLedger(opts, mode, {
      running: null,
      done: opts.live ? [...new Set([...ledger.done, scenario])] : ledger.done,
      lastVerdict: opts.live ? { ...(ledger.lastVerdict ?? {}), [scenario]: 'FAIL' } : ledger.lastVerdict,
    });
    throw e;
  } finally {
    agent.clear(11);
    await browser.stopAll().catch(() => undefined);
    releaseLiveLock(liveLock);
  }
}
