/** M2 LIVE 개별 실행의 판정·게이트 규칙. Electron 조작과 분리해 단위 시험한다. */

export const M2_SCENARIO_IDS = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10', 'L11', 'L12', 'L13', 'L14', 'L15', 'L16'];
export const M2_FIRST_LIVE_SCENARIOS = ['L1', 'L2', 'L3', 'L4'];
export const M2_CURRENT_LIVE_SCENARIOS = ['L1', 'L2', 'L3'];
export const M2_L1_LIVE_PASS_ENV = 'AI_LAB_M2_L1_LIVE_PASS';
export const M2_L1_LIVE_PASS_VALUE = 'USER_CONFIRMED_L1_PASS';
export const M2_L2_LIVE_PASS_ENV = 'AI_LAB_M2_L2_LIVE_PASS';
export const M2_L2_LIVE_PASS_VALUE = 'USER_CONFIRMED_L2_PASS';
export const M2_CURRENT_LIVE_LABEL = 'L1·L2·L3';
export const M2_LIVE_RERUN_ENV = 'AI_LAB_ALLOW_M2_LIVE_RERUN';
export const M2_SCENARIO_MAX = { L1: 4, L2: 5, L3: 5, L4: 8, L5: 16, L6: 8, L7: 4, L8: 4, L9: 8, L10: 3, L11: 8, L12: 5, L13: 6, L14: 8, L15: 2, L16: 6 };
export const M2_SCENARIO_MAX_SUM = Object.values(M2_SCENARIO_MAX).reduce((a, b) => a + b, 0);
export const M2_PLAN_MAX_REQUESTS = 116;
export const M2_PLAN_MAX_COST_USD = 0.1392;
export const M2_SESSION_MAX_REQUESTS = 120;
export const M2_SESSION_MAX_COST_USD = 0.2;
export const LIVE_API_GATE = 'USER_APPROVED_COST:openai';
export const LIVE_M2_GATE = 'USER_APPROVED_COST';
export const M2_SCENARIO_GATE = 'AI_LAB_ALLOW_M2_SCENARIO';

export const M2_SCENARIO_REQUEST = {
  L1: '내 필수교육 어디까지 했나',
  L2: '개인정보 보호 인정 과정 찾아 줘',
  L3: '학습방 진도 알려 줘',
  L4: '내 필수교육 현황과 개인정보 인정 과정과 학습방 진도를 연결해서 알려 줘',
};

export function parseArgs(argv) {
  const live = argv.includes('--live');
  const scenarioEq = argv.find((a) => a.startsWith('--scenario='));
  const scenarioIdx = argv.indexOf('--scenario');
  const scenario = scenarioEq
    ? scenarioEq.slice('--scenario='.length)
    : scenarioIdx >= 0 && argv[scenarioIdx + 1] && !argv[scenarioIdx + 1].startsWith('--')
      ? argv[scenarioIdx + 1]
      : '';
  const outEq = argv.find((a) => a.startsWith('--out='));
  const mockEq = argv.find((a) => a.startsWith('--test-mock-openai='));
  return {
    live,
    scenario,
    outDir: outEq ? outEq.slice('--out='.length) : '',
    testMockOpenAi: mockEq ? mockEq.slice('--test-mock-openai='.length) : '',
  };
}

export function ledgerName(mode) {
  return mode === 'live' ? 'ledger-live.json' : 'ledger-mock.json';
}

export function assertTestMockOpenAi(url) {
  if (!url) return '';
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('시험용 모의 OpenAI 주소가 올바르지 않습니다.');
  }
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || !/^\/v1\/?$/.test(parsed.pathname)) {
    throw new Error('시험용 모의 OpenAI 는 http://127.0.0.1 만 허용합니다.');
  }
  return url.replace(/\/$/, '');
}

export async function probePaidPathClosed() {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createServer } = await import('vite');
  const root = new URL('..', import.meta.url).pathname;
  const server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const live = await server.ssrLoadModule('/src/main/m2/agent/live.ts');
    const budget = await server.ssrLoadModule('/src/main/m2/budget.ts');
    const dir = mkdtempSync(join(tmpdir(), 'm2-gate-probe-'));
    return await live.probeM2PaidPathClosed(budget.createM2Budget(join(dir, 'probe-budget.json')));
  } finally {
    await server.close();
  }
}

export function assertSingleScenario(scenario) {
  if (!scenario) throw new Error('시나리오를 하나만 지정하세요. 예: --scenario=L1');
  if (scenario === 'all') throw new Error('한 번에 시나리오 하나만 실행합니다. --scenario=all 은 거부합니다.');
  if (!M2_SCENARIO_IDS.includes(scenario)) throw new Error('알 수 없는 시나리오입니다.');
  if (!M2_FIRST_LIVE_SCENARIOS.includes(scenario)) throw new Error(`첫 실측 범위는 L1~L4 입니다. ${scenario} 는 실행하지 않습니다.`);
  return scenario;
}

export function assertCurrentLiveScenario(scenario) {
  const id = assertSingleScenario(scenario);
  if (!M2_CURRENT_LIVE_SCENARIOS.includes(id)) throw new Error(`이번 LIVE 실측 대상은 ${M2_CURRENT_LIVE_LABEL} 입니다. ${id} LIVE 는 실행하지 않습니다.`);
  return id;
}

export function liveNoNewUnsettled({ unsettledCountBefore, unsettledCountAfter, unsettledReservedUsdBefore, unsettledReservedUsdAfter }) {
  return unsettledCountAfter <= unsettledCountBefore
    && unsettledReservedUsdAfter <= unsettledReservedUsdBefore + 1e-12;
}

export function liveReservationsPreserved(before, after) {
  const left = before ?? {};
  const right = after ?? {};
  const beforeIds = Object.keys(left);
  const afterIds = Object.keys(right);
  if (beforeIds.length !== afterIds.length) return false;
  return beforeIds.every((id) => Object.prototype.hasOwnProperty.call(right, id) && right[id] === left[id]);
}

/** seed portal-a / learner-a 학습방. P-201 기대 진도는 null(미확인)이다. */
export const M2_L3_MOCK_CLASSROOM_PROGRESS = { 'P-201': null };

export function mockL3ExpectedClassroomProgress(overrides) {
  return { ...M2_L3_MOCK_CLASSROOM_PROGRESS, ...(overrides ?? {}) };
}

export function liveL3ProgressLabelConsistent(course) {
  const percent = course?.browserProgressPercent;
  const label = course?.browserProgressLabel;
  if (percent === undefined) return false;
  if (percent === null) return label === '미확인';
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return false;
  return label === `${percent}%`;
}

export function liveL3ProgressAccurate(course, expectedPercent) {
  if (!liveL3ProgressLabelConsistent(course)) return false;
  if (expectedPercent === null) {
    return course?.browserProgressPercent === null && course?.browserProgressLabel === '미확인';
  }
  if (typeof expectedPercent !== 'number' || !Number.isFinite(expectedPercent)) return false;
  return course?.browserProgressPercent === expectedPercent && course?.browserProgressLabel === `${expectedPercent}%`;
}

export function liveL3ClassroomLookups(courses, source) {
  return (courses ?? [])
    .filter((course) => Boolean(course?.externalCourseId) && Boolean(course?.browserProgressLabel))
    .map((course) => ({
      courseId: course.externalCourseId,
      progressPercent: course.browserProgressPercent === undefined ? null : course.browserProgressPercent,
      progressLabel: course.browserProgressLabel,
      source,
    }));
}

export function liveL3EvidenceOk(input) {
  if (!(input.toolsUsed ?? []).includes('lookup_my_progress')) return false;
  if ((input.lookupIds ?? []).length === 0) return false;
  if (input.source !== 'mock') return false;
  if (input.officialRecordsUnchanged !== true) return false;
  const expected = input.expectedProgress ?? mockL3ExpectedClassroomProgress();
  const courses = input.courses ?? [];
  const relevant = liveL3ClassroomLookups(courses, input.source);
  if (relevant.length === 0) return false;
  const expectedIds = Object.keys(expected);
  if (expectedIds.length === 0) return false;
  if (!expectedIds.every((id) => relevant.some((row) => row.courseId === id))) return false;
  return relevant.every((row) => {
    if (!Object.prototype.hasOwnProperty.call(expected, row.courseId)) return false;
    const course = courses.find((item) => item.externalCourseId === row.courseId);
    if (!course) return false;
    return liveL3ProgressAccurate(course, expected[row.courseId]);
  });
}

export function scenarioLivePassState(ledger, scenario) {
  const verdict = ledger?.lastVerdict?.[scenario];
  if (verdict === 'PASS') return true;
  if (verdict === 'FAIL' || verdict === 'BLOCKED') return false;
  return null;
}

export function l1LivePassState(ledger) {
  return scenarioLivePassState(ledger, 'L1');
}

export function l2LivePassState(ledger) {
  return scenarioLivePassState(ledger, 'L2');
}

export function reportShowsLivePass(report, scenario) {
  return report?.scenario === scenario && report?.mode === 'live' && report?.verdict === 'PASS';
}

export function reportShowsLiveFail(report, scenario) {
  return report?.scenario === scenario && report?.mode === 'live' && (report?.verdict === 'FAIL' || report?.verdict === 'BLOCKED');
}

export function reportShowsL1LivePass(report) {
  return reportShowsLivePass(report, 'L1');
}

export function reportShowsL1LiveFail(report) {
  return reportShowsLiveFail(report, 'L1');
}

export function reportShowsL2LivePass(report) {
  return reportShowsLivePass(report, 'L2');
}

export function reportShowsL2LiveFail(report) {
  return reportShowsLiveFail(report, 'L2');
}

function priorLivePassed(scenario, ledger, reports) {
  const fromLedger = scenarioLivePassState(ledger, scenario);
  if (fromLedger === true) return true;
  if (fromLedger === false) return false;
  for (const report of reports ?? []) {
    if (reportShowsLivePass(report, scenario)) return true;
    if (reportShowsLiveFail(report, scenario)) return false;
  }
  return false;
}

export function assertL1LivePassedForL2({ live, scenario, ledger, reports }) {
  if (!live || scenario !== 'L2') return;
  if (priorLivePassed('L1', ledger, reports)) return;
  throw new Error('LIVE L2 는 LIVE L1 PASS 이후에만 실행합니다.');
}

export function assertPriorLivePassedForL3({ live, scenario, ledger, reports }) {
  if (!live || scenario !== 'L3') return;
  if (priorLivePassed('L1', ledger, reports) && priorLivePassed('L2', ledger, reports)) return;
  throw new Error('LIVE L3 는 LIVE L1 PASS 와 LIVE L2 PASS 이후에만 실행합니다.');
}

export function liveRerunApproved(env, scenario) {
  return env[M2_LIVE_RERUN_ENV] === `USER_APPROVED_RERUN:${scenario}`;
}

export function livePassAllowed({ paidCalls, modelCalls, scenario }) {
  const cap = M2_SCENARIO_MAX[scenario];
  return paidCalls >= 1 && modelCalls <= cap && paidCalls <= cap;
}

export function assertLiveAllowed({ live, platform, env, scenario }) {
  if (!live) return;
  if (platform !== 'darwin') throw new Error('LIVE 통합 시험은 MacBook 에서만 실행합니다. 이 환경에서는 모의 실행만 허용됩니다.');
  if (env.AI_LAB_ALLOW_API !== LIVE_API_GATE || env.AI_LAB_ALLOW_M2_LIVE !== LIVE_M2_GATE) {
    throw new Error('LIVE 실행에는 AI_LAB_ALLOW_API=USER_APPROVED_COST:openai 와 AI_LAB_ALLOW_M2_LIVE=USER_APPROVED_COST 가 필요합니다.');
  }
  const expected = `USER_APPROVED_COST:${scenario}`;
  if (env[M2_SCENARIO_GATE] !== expected) {
    throw new Error(`LIVE 시나리오 ${scenario} 는 별도 승인(${M2_SCENARIO_GATE}=${expected})이 필요합니다.`);
  }
  if (!M2_CURRENT_LIVE_SCENARIOS.includes(scenario)) {
    throw new Error(`이번 LIVE 실측 대상은 ${M2_CURRENT_LIVE_LABEL} 입니다. ${scenario} LIVE 는 실행하지 않습니다.`);
  }
  if (scenario === 'L2' && env[M2_L1_LIVE_PASS_ENV] !== M2_L1_LIVE_PASS_VALUE) {
    throw new Error('LIVE L2 는 LIVE L1 PASS 이후에만 실행합니다.');
  }
  if (scenario === 'L3' && (env[M2_L1_LIVE_PASS_ENV] !== M2_L1_LIVE_PASS_VALUE || env[M2_L2_LIVE_PASS_ENV] !== M2_L2_LIVE_PASS_VALUE)) {
    throw new Error('LIVE L3 는 LIVE L1 PASS 와 LIVE L2 PASS 이후에만 실행합니다.');
  }
}

export function scenarioMaxSum() {
  return M2_SCENARIO_MAX_SUM;
}
