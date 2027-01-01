// M2 LIVE 개별 시나리오 실행. 기본은 닫힌 게이트의 모의 실행.
// LIVE 는 --live, MacBook, 두 게이트, L1 시나리오 승인이 모두 있을 때만 연다.
// 사용: npm run build && npm run m2:live-integration -- --scenario=L1
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  connectPage,
  createUi,
  launchElectron,
  sleep,
  stopElectron,
  waitForPage,
} from './m2-cdp.mjs';
import {
  M2_PLAN_MAX_COST_USD,
  M2_PLAN_MAX_REQUESTS,
  M2_SCENARIO_MAX,
  M2_SCENARIO_REQUEST,
  M2_SESSION_MAX_COST_USD,
  M2_SESSION_MAX_REQUESTS,
  assertCurrentLiveScenario,
  assertL1LivePassedForL2,
  assertLiveAllowed,
  assertPriorLivePassedForL3,
  assertSingleScenario,
  assertTestMockOpenAi,
  ledgerName,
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
  parseArgs,
  probePaidPathClosed,
} from './m2-live-plan.mjs';

const ROOT = join(dirname(new URL(import.meta.url).pathname), '..');
const args = parseArgs(process.argv.slice(2));
const mode = args.live ? 'live' : 'mock';
let liveLock = null;
const SECRETISH = /(sk-[A-Za-z0-9_-]{8,}|mock-portal-pass-|mock-learner-pass|Bearer\s+\S+)/gi;

function redact(text) {
  return String(text ?? '').replace(SECRETISH, '[숨김]');
}

function realUserDataDir() {
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'ai-provider-test-lab');
  return join(homedir(), '.config', 'ai-provider-test-lab');
}

function snapshotFile(path) {
  if (!existsSync(path)) return { path, missing: true, bytes: null };
  return { path, missing: false, bytes: readFileSync(path) };
}

function sameSnapshot(before) {
  const after = snapshotFile(before.path);
  if (before.missing !== after.missing) return false;
  if (before.missing) return true;
  return before.bytes.equals(after.bytes);
}

function reservedMicroUsd(reservations) {
  if (!reservations || typeof reservations !== 'object') return 0;
  return Object.values(reservations).reduce((sum, micro) => sum + (micro ?? 0), 0);
}

function settledCostUsd(costMicroUsd, reservations) {
  return Math.max(0, (costMicroUsd ?? 0) - reservedMicroUsd(reservations)) / 1_000_000;
}

function readBudget(path) {
  const empty = {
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
  const p = JSON.parse(readFileSync(path, 'utf8'));
  const reservedMicro = reservedMicroUsd(p.reservations);
  return {
    requests: p.requests ?? 0,
    costUsd: (p.costMicroUsd ?? 0) / 1_000_000,
    inputTokens: p.inputTokens ?? 0,
    outputTokens: p.outputTokens ?? 0,
    unsettled: p.unsettled ?? 0,
    unsettledReservedUsd: reservedMicro / 1_000_000,
    settledCostUsd: settledCostUsd(p.costMicroUsd ?? 0, p.reservations),
    reservations: { ...(p.reservations ?? {}) },
    missing: false,
  };
}

function budgetDeltaOf(before, after, matchesReport) {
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

function liveLedgerFile() {
  if (process.env.AI_LAB_M2_TEST_HARNESS === '1') {
    const path = process.env.AI_LAB_M2_LIVE_LEDGER_PATH;
    if (!path) throw new Error('시험용 LIVE 기록 경로가 필요합니다');
    return path;
  }
  return join(realUserDataDir(), 'lab', 'm2-live-run-ledger.json');
}

function ledgerFile(outDir) {
  return mode === 'live' ? liveLedgerFile() : join(outDir, ledgerName(mode));
}

function readLedger(outDir) {
  const path = ledgerFile(outDir);
  if (!existsSync(path)) return { running: null, done: [] };
  const parsed = JSON.parse(readFileSync(path, 'utf8'));
  return { running: parsed.running ?? null, done: parsed.done ?? [], lastVerdict: parsed.lastVerdict };
}

function readJsonIfExists(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function writeLedger(outDir, ledger) {
  const path = ledgerFile(outDir);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(ledger, null, 2)}\n`, { mode: 0o600 });
}

function acquireLiveLock() {
  const lock = `${liveLedgerFile()}.lock`;
  mkdirSync(dirname(lock), { recursive: true });
  try {
    closeSync(openSync(lock, 'wx'));
  } catch {
    throw new Error('이미 실행 중인 시나리오가 있습니다');
  }
  return lock;
}

function releaseLiveLock(lock) {
  if (!lock) return;
  try { unlinkSync(lock); } catch { /* 잠금 파일이 없어도 보고는 남긴다 */ }
}

function budgetMatches(after, report) {
  const delta = report.budgetDelta;
  const requestsOk = after.requests === delta.requestsAfter && delta.requestDelta === after.requests - delta.requestsBefore;
  const tokensOk = after.inputTokens === delta.inputTokensAfter
    && after.outputTokens === delta.outputTokensAfter
    && report.inputTokens === delta.inputTokensAfter - delta.inputTokensBefore
    && report.outputTokens === delta.outputTokensAfter - delta.outputTokensBefore;
  const costOk = Math.round(after.costUsd * 1_000_000) === Math.round(delta.costAfter * 1_000_000)
    && Math.round(delta.costDelta * 1_000_000) === Math.round((delta.costAfter - delta.costBefore) * 1_000_000);
  const reportOk = mode === 'live'
    ? report.requests === delta.requestDelta && Math.round(report.costUsd * 1_000_000) === Math.round(delta.costDelta * 1_000_000)
    : report.requests === 0 && report.costUsd === 0 && delta.requestDelta === 0;
  return requestsOk && tokensOk && costOk && reportOk;
}

function emptyDelta() {
  return budgetDeltaOf(
    { requests: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, unsettled: 0, unsettledReservedUsd: 0, settledCostUsd: 0, reservations: {}, missing: true },
    { requests: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, unsettled: 0, unsettledReservedUsd: 0, settledCostUsd: 0, reservations: {}, missing: true },
    true,
  );
}

function preserveLatestAttempt(outDir, stem) {
  const latestJson = join(outDir, `${stem}.json`);
  if (!existsSync(latestJson)) return null;
  let n = 1;
  while (existsSync(join(outDir, `${stem}-attempt-${n}.json`))) n += 1;
  const attemptStem = `${stem}-attempt-${n}`;
  copyFileSync(latestJson, join(outDir, `${attemptStem}.json`));
  const latestMd = join(outDir, `${stem}.md`);
  if (existsSync(latestMd)) copyFileSync(latestMd, join(outDir, `${attemptStem}.md`));
  return attemptStem;
}

function writeReport(outDir, report, stem) {
  mkdirSync(outDir, { recursive: true });
  const safe = {
    ...report,
    evidenceSummary: redact(report.evidenceSummary),
    failureReason: report.failureReason ? redact(report.failureReason) : null,
    verificationKind: report.verificationKind ?? (report.mode === 'live' ? 'live' : 'mock-only'),
    ...(report.scenario === 'L3'
      ? {
        liveL3Verification: report.liveL3Verification ?? (report.mode === 'live' ? report.verdict : 'NOT TESTED'),
        mockL3Verification: report.mockL3Verification ?? (report.mode === 'mock' ? report.verdict : 'mock-only'),
      }
      : {}),
    apiError: report.apiError
      ? {
        ...report.apiError,
        message: redact(report.apiError.message),
        ...(report.apiError.detail ? { detail: redact(report.apiError.detail) } : {}),
      }
      : null,
  };
  const name = stem ?? `${safe.scenario}-${safe.mode}`;
  preserveLatestAttempt(outDir, name);
  writeFileSync(join(outDir, `${name}.json`), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 });
  const mdApi = safe.apiError
    ? [
      `- API HTTP: ${safe.apiError.status ?? '없음'}`,
      `- API 코드: ${safe.apiError.code ?? '없음'}`,
      `- API param: ${safe.apiError.param ?? '없음'}`,
      `- API 요청 ID: ${safe.apiError.requestId ?? '없음'}`,
      `- API 상세: ${safe.apiError.detail ?? '없음'}`,
    ]
    : [];
  writeFileSync(join(outDir, `${name}.md`), [
    `# M2 LIVE ${safe.scenario} ${safe.mode}`,
    '',
    `- 판정: ${safe.verdict}`,
    `- 실제 요청 수: ${safe.requests}`,
    `- 입력 토큰: ${safe.inputTokens}`,
    `- 출력 토큰: ${safe.outputTokens}`,
    `- 비용(누적 차이, 정산+예약): $${Number(safe.costUsd).toFixed(6)}`,
    `- 정산된 비용 차이: $${Number(safe.budgetDelta.settledCostDelta ?? 0).toFixed(6)}`,
    `- 미정산 예약 잔액(종료 시점): $${Number(safe.budgetDelta.unsettledReservedUsdAfter ?? 0).toFixed(6)} (건수 ${safe.budgetDelta.unsettledCountAfter ?? 0})`,
    `- 모델 호출: ${safe.modelCalls}`,
    `- 도구 호출: ${safe.toolCalls}`,
    `- 도구: ${(safe.toolsUsed ?? []).join(', ') || '없음'}`,
    `- 검증 구분: ${safe.verificationKind ?? (safe.mode === 'live' ? 'live' : 'mock-only')}`,
    ...(safe.scenario === 'L3'
      ? [
        `- LIVE L3 검증: ${safe.liveL3Verification ?? (safe.mode === 'live' ? safe.verdict : 'NOT TESTED')}`,
        `- MOCK L3 검증: ${safe.mockL3Verification ?? (safe.mode === 'mock' ? safe.verdict : 'mock-only')}`,
        ...(safe.classroomLookups ?? []).map((row) => `- 학습방 조회: 과정 ${row.courseId} 진도 ${row.progressPercent === null ? 'null' : String(row.progressPercent)} 표시 ${row.progressLabel} 출처 ${row.source}`),
      ]
      : []),
    `- 근거: ${safe.evidenceSummary}`,
    `- 실패 사유: ${safe.failureReason ?? '없음'}`,
    ...mdApi,
    `- Electron 종료: ${safe.electronExited ? '예' : '아니오'}`,
    `- 종료 후 게이트 닫힘: ${safe.gateClosedAfter ? '예' : '아니오'}`,
    `- M1 예산 불변: ${safe.m1BudgetUnchanged ? '예' : '아니오'}`,
    `- M2 예산 누적: ${safe.m2BudgetAccumulated ? '예' : '아니오'}`,
    `- 예산 요청 차이: ${safe.budgetDelta.requestDelta}`,
    `- 예산 비용 차이: $${Number(safe.budgetDelta.costDelta).toFixed(6)}`,
    `- 보고서와 예산 차이 일치: ${safe.budgetDelta.matchesReport ? '예' : '아니오'}`,
    '',
  ].join('\n'), { mode: 0o600 });
}

function l3VerificationFields(scenario, reportMode, verdict) {
  const verificationKind = reportMode === 'live' ? 'live' : 'mock-only';
  if (scenario !== 'L3') return { verificationKind };
  return {
    verificationKind,
    liveL3Verification: reportMode === 'live' ? verdict : 'NOT TESTED',
    mockL3Verification: reportMode === 'mock' ? verdict : 'mock-only',
  };
}

function blockedReport(scenario, reason, verdict = 'BLOCKED') {
  return {
    scenario: scenario || 'unknown',
    mode,
    verdict,
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    modelCalls: 0,
    toolCalls: 0,
    toolsUsed: [],
    evidenceSummary: reason,
    failureReason: reason,
    apiError: null,
    electronExited: true,
    gateClosedAfter: false,
    m1BudgetUnchanged: true,
    m2BudgetAccumulated: false,
    budgetDelta: emptyDelta(),
    paidCalls: 0,
    ...l3VerificationFields(scenario, mode, verdict),
  };
}

function judge(id, answer) {
  const evidence = answer?.evidence;
  if (!answer || answer.status !== 'SUCCEEDED' || !evidence) return { verdict: 'FAIL', summary: '앱이 다시 읽은 성공 근거가 없습니다' };
  if (!evidence.officialRecordsUnchanged) return { verdict: 'FAIL', summary: '조회가 공식 실적을 바꿨습니다' };
  if (id === 'L1') {
    const ok = (answer.toolsUsed ?? []).includes('read_own_status') && evidence.topics?.some((t) => t.title === '개인정보 보호 교육' && t.progressLabel === '미확인');
    return ok ? { verdict: 'PASS', summary: '본인 필수교육 현황과 미확인 진도를 다시 읽었습니다' } : { verdict: 'FAIL', summary: '본인 현황 근거가 없습니다' };
  }
  if (id === 'L2') {
    const ok = (answer.toolsUsed ?? []).includes('search_recognized_courses')
      && (evidence.lookupIds ?? []).length > 0
      && evidence.source === 'mock'
      && evidence.courses?.some((c) => c.externalCourseId === 'P-201' && c.linkedCourseId === 'course-portal-a-p201-2026');
    return ok ? { verdict: 'PASS', summary: '검색 근거와 P-201 연결을 확인했습니다' } : { verdict: 'FAIL', summary: '검색 연결 근거가 없습니다' };
  }
  if (id === 'L3') {
    const ok = liveL3EvidenceOk({
      toolsUsed: answer.toolsUsed ?? [],
      lookupIds: evidence.lookupIds ?? [],
      source: evidence.source,
      officialRecordsUnchanged: evidence.officialRecordsUnchanged,
      courses: evidence.courses ?? [],
      expectedProgress: mockL3ExpectedClassroomProgress(),
    });
    return ok ? { verdict: 'PASS', summary: '학습방 진도를 확인했습니다. 미확인과 확인된 0%를 구분하고 공식 실적은 유지했습니다' } : { verdict: 'FAIL', summary: '학습방 조회 근거가 없거나 조회 진도가 모의 기관 기대값과 맞지 않습니다' };
  }
  const linked = evidence.courses?.some((c) => c.externalCourseId === 'P-201' && c.linkedCourseId === 'course-portal-a-p201-2026');
  const status = evidence.topics?.some((t) => t.title === '개인정보 보호 교육');
  const ok = linked && status && (evidence.lookupIds ?? []).length >= 2;
  return ok ? { verdict: 'PASS', summary: '현황과 검색·학습방 조회를 연결했습니다' } : { verdict: 'FAIL', summary: '연결 근거가 부족합니다' };
}

async function clickBrowser(session, text) {
  const ok = await session.evaluate(`(() => {
    const b = [...document.querySelectorAll('.m2-browser-panel button')].find((x) => x.textContent.includes(${JSON.stringify(text)}));
    if (!b) return false;
    b.click();
    return true;
  })()`);
  if (!ok) throw new Error(`버튼을 찾지 못했습니다: ${text}`);
  await sleep(400);
}

async function finish(outDir, report, stem, code) {
  writeReport(outDir, report, stem);
  const name = stem ?? `${report.scenario}-${report.mode}`;
  if (!existsSync(join(outDir, `${name}.json`)) || !existsSync(join(outDir, `${name}.md`))) {
    console.error('보고서가 없어 실행을 실패로 봅니다');
    process.exit(1);
  }
  if (code !== 0) console.error(redact(report.failureReason ?? report.evidenceSummary));
  else console.log(`${report.verdict} ${report.scenario} ${report.mode} 요청 ${report.requests} 비용 $${Number(report.costUsd).toFixed(6)}`);
  process.exit(code);
}

async function refuse(outDir, scenario, reason, verdict = 'BLOCKED') {
  const report = blockedReport(scenario, reason, verdict);
  report.gateClosedAfter = await probePaidPathClosed();
  await finish(outDir, report, `${scenario || 'unknown'}-${mode}-refused`, 1);
}

async function main() {
  const outDir = args.outDir || join(ROOT, 'reports', 'm2-live');
  mkdirSync(outDir, { recursive: true });

  let scenario = args.scenario;
  let testMockOpenAi = '';
  try {
    scenario = assertSingleScenario(args.scenario);
    if (args.live) scenario = assertCurrentLiveScenario(scenario);
    testMockOpenAi = assertTestMockOpenAi(args.testMockOpenAi);
    if (testMockOpenAi && !args.live) throw new Error('시험용 모의 OpenAI 는 --live 시험 경로에서만 씁니다.');
    if (args.live && !testMockOpenAi && process.platform !== 'darwin') {
      throw new Error('LIVE 통합 시험은 MacBook 에서만 실행합니다. 이 환경에서는 모의 실행만 허용됩니다.');
    }
    if (args.live && (scenario === 'L2' || scenario === 'L3')) {
      const previewOut = args.outDir || join(ROOT, 'reports', 'm2-live');
      const ledger = existsSync(liveLedgerFile()) ? JSON.parse(readFileSync(liveLedgerFile(), 'utf8')) : { done: [] };
      const reports = [
        readJsonIfExists(join(previewOut, 'L1-live.json')),
        readJsonIfExists(join(ROOT, 'reports', 'm2-live', 'L1-live.json')),
        readJsonIfExists(join(previewOut, 'L2-live.json')),
        readJsonIfExists(join(ROOT, 'reports', 'm2-live', 'L2-live.json')),
      ];
      if (scenario === 'L2') {
        assertL1LivePassedForL2({ live: true, scenario, ledger, reports });
        process.env[M2_L1_LIVE_PASS_ENV] = M2_L1_LIVE_PASS_VALUE;
      }
      if (scenario === 'L3') {
        assertPriorLivePassedForL3({ live: true, scenario, ledger, reports });
        process.env[M2_L1_LIVE_PASS_ENV] = M2_L1_LIVE_PASS_VALUE;
        process.env[M2_L2_LIVE_PASS_ENV] = M2_L2_LIVE_PASS_VALUE;
      }
    }
    if (!testMockOpenAi) assertLiveAllowed({ live: args.live, platform: process.platform, env: process.env, scenario });
    else {
      assertLiveAllowed({
        live: true,
        platform: 'darwin',
        env: process.env,
        scenario,
      });
    }
  } catch (e) {
    await refuse(outDir, args.scenario || 'unknown', e instanceof Error ? e.message : String(e));
  }

  if (!existsSync(join(ROOT, 'out', 'main', 'index.js'))) {
    await refuse(outDir, scenario, '먼저 npm run build 를 실행하세요', 'FAIL');
  }

  if (mode === 'live') {
    try {
      liveLock = acquireLiveLock();
    } catch (e) {
      await refuse(outDir, scenario, e instanceof Error ? e.message : String(e));
    }
  }

  const ledger = readLedger(outDir);
  if (ledger.running) {
    releaseLiveLock(liveLock);
    await refuse(outDir, scenario, '이미 실행 중인 시나리오가 있습니다');
  }
  if (ledger.done.includes(scenario) && !(mode === 'live' && liveRerunApproved(process.env, scenario))) {
    releaseLiveLock(liveLock);
    await refuse(outDir, scenario, `시나리오 ${scenario} 는 이미 끝나 다시 실행하지 않습니다`);
  }

  const realDir = realUserDataDir();
  const m1Path = join(realDir, 'lab', 'api-budget.m1-openai.json');
  const m2RealPath = join(realDir, 'lab', 'api-budget.m2-openai.json');
  const m1Before = snapshotFile(m1Path);
  const m2RealBefore = snapshotFile(m2RealPath);
  const workDir = mkdtempSync(join(tmpdir(), 'm2-live-'));
  const budgetFile = mode === 'live' && !testMockOpenAi ? m2RealPath : join(workDir, 'lab', 'api-budget.m2-openai.json');
  const before = readBudget(budgetFile);
  if (before.requests >= M2_SESSION_MAX_REQUESTS || before.costUsd >= M2_SESSION_MAX_COST_USD) {
    releaseLiveLock(liveLock);
    await refuse(outDir, scenario, 'M2 세션 상한 120회 또는 $0.20 에 도달해 새 요청을 시작하지 않습니다.', 'FAIL');
  }
  if (before.requests >= M2_PLAN_MAX_REQUESTS || before.costUsd >= M2_PLAN_MAX_COST_USD) {
    releaseLiveLock(liveLock);
    await refuse(outDir, scenario, 'M2 계획 한도 116회 또는 $0.1392 에 도달해 새 요청을 시작하지 않습니다.', 'FAIL');
  }

  writeLedger(outDir, { running: scenario, done: ledger.done });
  const port = 9800 + Math.floor(Math.random() * 80);
  const extraEnv = {
    AI_LAB_M2_MOCK_BROWSER_LOGIN: '1',
    AI_LAB_M2_BROWSER_HEADLESS: '1',
    AI_LAB_M2_LIVE_SCENARIO: scenario,
    AI_LAB_M2_BUDGET_PATH: budgetFile,
  };
  if (mode === 'live') {
    extraEnv.AI_LAB_ALLOW_API = process.env.AI_LAB_ALLOW_API;
    extraEnv.AI_LAB_ALLOW_M2_LIVE = process.env.AI_LAB_ALLOW_M2_LIVE;
    extraEnv.AI_LAB_ALLOW_M2_SCENARIO = process.env.AI_LAB_ALLOW_M2_SCENARIO;
    if (scenario === 'L2' || scenario === 'L3') extraEnv[M2_L1_LIVE_PASS_ENV] = M2_L1_LIVE_PASS_VALUE;
    if (scenario === 'L3') extraEnv[M2_L2_LIVE_PASS_ENV] = M2_L2_LIVE_PASS_VALUE;
    if (testMockOpenAi) {
      extraEnv.AI_LAB_M2_TEST_HARNESS = '1';
      extraEnv.AI_LAB_M2_TEST_OPENAI_BASE = testMockOpenAi;
    } else {
      extraEnv.AI_LAB_API_CREDENTIALS_FROM = join(realDir, 'api-credentials');
    }
  }

  let child;
  let session;
  let report;
  try {
    child = launchElectron(workDir, port, extraEnv);
    session = await connectPage(await waitForPage(port));
    const ui = createUi(session);
    await sleep(1500);
    const remote = session.networkUrls.filter((url) => {
      try {
        const host = new URL(url).hostname;
        return host && host !== '127.0.0.1' && host !== 'localhost' && !url.startsWith('file:') && !url.startsWith('devtools:');
      } catch {
        return false;
      }
    });
    if (remote.some((url) => url.includes('api.openai.com') || url.includes('edu.cbe.go.kr') || url.includes('learning.neti.go.kr'))) {
      if (mode !== 'live' || testMockOpenAi) throw new Error('닫힌 게이트 또는 모의 응답 실행에서 원격 요청이 감지되었습니다');
    }
    await ui.login('learner1', 'mock-learner-pass');
    await ui.waitFor('자연어 조회');
    if (scenario !== 'L1') {
      await clickBrowser(session, '브라우저 실행');
      await clickBrowser(session, '로그인 화면 열기');
      await clickBrowser(session, '모의 시험 로그인');
    }
    const current = await ui.sessionView();
    if (!current?.ok) throw new Error('세션이 없습니다');
    const asked = await session.evaluate(`window.m2Agent.ask(${JSON.stringify(current.value.sessionId)}, ${JSON.stringify(M2_SCENARIO_REQUEST[scenario])})`);
    if (!asked?.ok) throw new Error(asked?.error ?? '자연어 조회 실패');
    const answer = asked.value;
    const judged = judge(scenario, answer);
    const after = readBudget(budgetFile);
    const requestDelta = after.requests - before.requests;
    const costDelta = after.costUsd - before.costUsd;
    const paid = mode === 'live' ? answer.paidCalls : 0;
    report = {
      scenario,
      mode,
      verdict: judged.verdict,
      requests: mode === 'live' ? requestDelta : 0,
      inputTokens: after.inputTokens - before.inputTokens,
      outputTokens: after.outputTokens - before.outputTokens,
      costUsd: mode === 'live' ? costDelta : 0,
      modelCalls: answer.modelCalls,
      toolCalls: answer.toolCalls,
      toolsUsed: answer.toolsUsed ?? [],
      evidenceSummary: judged.summary,
      failureReason: answer.failureReason,
      apiError: answer.apiError ?? null,
      electronExited: false,
      gateClosedAfter: false,
      m1BudgetUnchanged: sameSnapshot(m1Before),
      m2BudgetAccumulated: false,
      budgetDelta: budgetDeltaOf(before, after, mode === 'live' ? requestDelta === paid : requestDelta === 0 && paid === 0),
      paidCalls: paid,
      maxModelCalls: M2_SCENARIO_MAX[scenario],
      ...(scenario === 'L3'
        ? { classroomLookups: liveL3ClassroomLookups(answer.evidence?.courses, answer.evidence?.source ?? 'mock') }
        : {}),
    };
    if (!report.budgetDelta.matchesReport) report.verdict = 'FAIL';
    if (mode === 'live' && report.verdict === 'PASS' && !livePassAllowed({ paidCalls: paid, modelCalls: answer.modelCalls, scenario })) {
      report.verdict = 'FAIL';
      report.evidenceSummary = paid < 1 ? 'LIVE PASS 는 유료 호출이 1회 이상이어야 합니다' : 'LIVE 호출이 시나리오 상한을 넘었습니다';
    }
    if (mode === 'live' && scenario === 'L2' && report.verdict === 'PASS' && !liveNoNewUnsettled(report.budgetDelta)) {
      report.verdict = 'FAIL';
      report.evidenceSummary = '신규 미정산 예약이 발생했습니다';
    }
    if (mode === 'live' && scenario === 'L3' && report.verdict === 'PASS' && !liveReservationsPreserved(before.reservations, after.reservations)) {
      report.verdict = 'FAIL';
      report.evidenceSummary = liveNoNewUnsettled(report.budgetDelta) ? '기존 미정산 예약 ID 또는 금액이 바뀌었습니다' : '신규 미정산 예약이 발생했습니다';
    }
    session.close();
  } catch (e) {
    const after = readBudget(budgetFile);
    report = {
      ...blockedReport(scenario, e instanceof Error ? e.message : String(e), 'FAIL'),
      requests: mode === 'live' ? after.requests - before.requests : 0,
      inputTokens: after.inputTokens - before.inputTokens,
      outputTokens: after.outputTokens - before.outputTokens,
      costUsd: mode === 'live' ? after.costUsd - before.costUsd : 0,
      budgetDelta: budgetDeltaOf(before, after, true),
      apiError: null,
      m1BudgetUnchanged: sameSnapshot(m1Before),
    };
    try { session?.close(); } catch { /* 종료 보고를 남긴다 */ }
  }

  const electronExited = await stopElectron(child);
  report.electronExited = electronExited;
  if (!electronExited) {
    report.verdict = 'FAIL';
    report.failureReason = 'Electron 프로세스가 종료되지 않았습니다';
  }

  const gateClosedAfter = await probePaidPathClosed();
  report.gateClosedAfter = gateClosedAfter;
  if (!gateClosedAfter) {
    report.verdict = 'FAIL';
    report.failureReason = '종료 후 유료 경로가 다시 열렸습니다';
  }

  report.m1BudgetUnchanged = sameSnapshot(m1Before);
  if (!report.m1BudgetUnchanged) {
    report.verdict = 'FAIL';
    report.evidenceSummary = 'M1 예산 파일이 바뀌었습니다';
  }

  const realM2Unchanged = sameSnapshot(m2RealBefore);
  if (mode === 'mock') {
    report.m2BudgetAccumulated = false;
    if (!realM2Unchanged || report.budgetDelta.requestDelta !== 0) {
      report.verdict = 'FAIL';
      report.evidenceSummary = 'MOCK 실행이 실제 M2 누적 예산을 바꿨습니다';
    }
  } else if (testMockOpenAi) {
    report.m2BudgetAccumulated = report.budgetDelta.requestDelta > 0 && report.budgetDelta.costDelta > 0 && realM2Unchanged;
    if (!report.m2BudgetAccumulated) {
      report.verdict = 'FAIL';
      report.evidenceSummary = '모의 응답 정산이 누적되지 않았거나 실제 M2 예산이 바뀌었습니다';
    }
  } else {
    const afterLive = readBudget(m2RealPath);
    report.m2BudgetAccumulated = afterLive.requests >= before.requests
      && afterLive.costUsd >= before.costUsd
      && report.paidCalls >= 1
      && afterLive.requests > before.requests
      && afterLive.costUsd > before.costUsd;
    if (!report.m2BudgetAccumulated) {
      report.verdict = 'FAIL';
      report.evidenceSummary = 'M2 예산이 누적되지 않았거나 초기화되었습니다';
    }
  }

  const finalBudget = readBudget(budgetFile);
  if (!budgetMatches(finalBudget, report)) {
    report.verdict = 'FAIL';
    report.evidenceSummary = '최종 예산 파일과 보고서 누적값이 일치하지 않습니다';
    report.budgetDelta.matchesReport = false;
  }
  if (mode === 'live' && report.verdict === 'PASS' && !livePassAllowed({
    paidCalls: report.paidCalls,
    modelCalls: report.modelCalls,
    scenario,
  })) {
    report.verdict = 'FAIL';
    report.evidenceSummary = report.paidCalls < 1 ? 'LIVE PASS 는 유료 호출이 1회 이상이어야 합니다' : 'LIVE 호출이 시나리오 상한을 넘었습니다';
  }
  if (mode === 'live' && scenario === 'L2' && report.verdict === 'PASS' && !liveNoNewUnsettled(report.budgetDelta)) {
    report.verdict = 'FAIL';
    report.evidenceSummary = '신규 미정산 예약이 발생했습니다';
  }
  if (mode === 'live' && scenario === 'L3' && report.verdict === 'PASS' && !liveReservationsPreserved(before.reservations, finalBudget.reservations)) {
    report.verdict = 'FAIL';
    report.evidenceSummary = liveNoNewUnsettled(report.budgetDelta) ? '기존 미정산 예약 ID 또는 금액이 바뀌었습니다' : '신규 미정산 예약이 발생했습니다';
  }
  Object.assign(report, l3VerificationFields(scenario, mode, report.verdict));

  const attempted = mode === 'live' || report.verdict === 'PASS';
  writeLedger(outDir, {
    running: null,
    done: attempted ? [...new Set([...ledger.done, scenario])] : ledger.done,
    lastVerdict: attempted ? { ...(ledger.lastVerdict ?? {}), [scenario]: report.verdict } : ledger.lastVerdict,
  });
  releaseLiveLock(liveLock);
  await finish(outDir, report, undefined, report.verdict === 'PASS' ? 0 : 1);
}

main().catch(async (e) => {
  releaseLiveLock(liveLock);
  const outDir = args.outDir || join(ROOT, 'reports', 'm2-live');
  try {
    await refuse(outDir, args.scenario || 'unknown', e instanceof Error ? e.message : String(e), 'FAIL');
  } catch {
    console.error('보고서가 없어 실행을 실패로 봅니다');
    process.exit(1);
  }
});
