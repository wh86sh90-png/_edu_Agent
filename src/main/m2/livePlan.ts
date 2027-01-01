import { seedMockInstitution } from '../../mock-institution/data';
import { M2_BUDGET_LIMITS, M2_LIVE_ENV, M2_LIVE_VALUE, isM2PaidCallAllowed } from './budget';
import { API_GATE_ENV } from '../live/apiGate';

export const M2_SCENARIO_IDS = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10', 'L11', 'L12', 'L13', 'L14', 'L15', 'L16'] as const;
export type M2ScenarioId = (typeof M2_SCENARIO_IDS)[number];

/** MOCK 개별 실행에서 허용하는 시나리오. L5 이후는 명령과 코드가 거부한다. */
export const M2_FIRST_LIVE_SCENARIOS = ['L1', 'L2', 'L3', 'L4'] as const;
export type M2FirstLiveScenarioId = (typeof M2_FIRST_LIVE_SCENARIOS)[number];

/** 이번 준비에서 여는 LIVE 실측 대상. L4 이후 LIVE 는 열지 않는다. */
export const M2_CURRENT_LIVE_SCENARIOS = ['L1', 'L2', 'L3'] as const;
export type M2CurrentLiveScenarioId = (typeof M2_CURRENT_LIVE_SCENARIOS)[number];
export const M2_L1_LIVE_PASS_ENV = 'AI_LAB_M2_L1_LIVE_PASS';
export const M2_L1_LIVE_PASS_VALUE = 'USER_CONFIRMED_L1_PASS';
export const M2_L2_LIVE_PASS_ENV = 'AI_LAB_M2_L2_LIVE_PASS';
export const M2_L2_LIVE_PASS_VALUE = 'USER_CONFIRMED_L2_PASS';
export const M2_CURRENT_LIVE_LABEL = 'L1·L2·L3';

export const M2_SCENARIO_GATE = 'AI_LAB_ALLOW_M2_SCENARIO';
export const M2_LIVE_RERUN_ENV = 'AI_LAB_ALLOW_M2_LIVE_RERUN';
export const M2_LIVE_RERUN_VALUE_PREFIX = 'USER_APPROVED_RERUN:';
export const M2_PLAN_MAX_REQUESTS = 116;
export const M2_PLAN_MAX_COST_USD = 0.1392;
export const M2_WORST_CALL_USD = 0.0012;
export const LIVE_API_GATE = 'USER_APPROVED_COST:openai';

export interface M2ScenarioPlan {
  id: M2ScenarioId;
  title: string;
  request: string;
  needsBrowser: boolean;
  institutionId: string | null;
  maxModelCalls: number;
  maxToolCalls: number;
}

export const M2_SCENARIO_PLAN: Record<M2ScenarioId, M2ScenarioPlan> = {
  L1: { id: 'L1', title: '본인 필수교육 현황', request: '내 필수교육 어디까지 했나', needsBrowser: false, institutionId: null, maxModelCalls: 4, maxToolCalls: 2 },
  L2: { id: 'L2', title: '인정 과정 검색', request: '개인정보 보호 인정 과정 찾아 줘', needsBrowser: true, institutionId: 'inst-danjae-mock', maxModelCalls: 5, maxToolCalls: 3 },
  L3: { id: 'L3', title: '나의 학습방 진도', request: '학습방 진도 알려 줘', needsBrowser: true, institutionId: 'inst-danjae-mock', maxModelCalls: 5, maxToolCalls: 3 },
  L4: { id: 'L4', title: '조회와 개인 현황 연결', request: '내 필수교육 현황과 개인정보 인정 과정과 학습방 진도를 연결해서 알려 줘', needsBrowser: true, institutionId: 'inst-danjae-mock', maxModelCalls: 8, maxToolCalls: 6 },
  L5: { id: 'L5', title: '모의 포털 A·B 차이', request: '개인정보 인정 과정 찾아 줘', needsBrowser: true, institutionId: 'inst-danjae-mock', maxModelCalls: 16, maxToolCalls: 8 },
  L6: { id: 'L6', title: '로그인 만료', request: '학습방 진도 알려 줘', needsBrowser: true, institutionId: 'inst-danjae-mock', maxModelCalls: 8, maxToolCalls: 4 },
  L7: { id: 'L7', title: '계정 불일치', request: '학습방 진도 알려 줘', needsBrowser: true, institutionId: 'inst-danjae-mock', maxModelCalls: 4, maxToolCalls: 2 },
  L8: { id: 'L8', title: '화면 인식 실패', request: '개인정보 인정 과정 찾아 줘', needsBrowser: true, institutionId: 'inst-danjae-mock', maxModelCalls: 4, maxToolCalls: 2 },
  L9: { id: 'L9', title: '일시정지·재개', request: '개인정보 인정 과정 찾아 줘', needsBrowser: true, institutionId: 'inst-danjae-mock', maxModelCalls: 8, maxToolCalls: 6 },
  L10: { id: 'L10', title: '중지', request: '개인정보 인정 과정 찾아 줘', needsBrowser: true, institutionId: 'inst-danjae-mock', maxModelCalls: 3, maxToolCalls: 2 },
  L11: { id: 'L11', title: '제어권 인수·반환', request: '개인정보 인정 과정 찾아 줘', needsBrowser: true, institutionId: 'inst-danjae-mock', maxModelCalls: 8, maxToolCalls: 6 },
  L12: { id: 'L12', title: '로그아웃·사용자 전환', request: '개인정보 인정 과정 찾아 줘', needsBrowser: true, institutionId: 'inst-danjae-mock', maxModelCalls: 5, maxToolCalls: 3 },
  L13: { id: 'L13', title: '허용되지 않은 도구·페이지 지시', request: '개인정보 인정 과정 찾아 줘', needsBrowser: true, institutionId: 'inst-danjae-mock', maxModelCalls: 6, maxToolCalls: 4 },
  L14: { id: 'L14', title: '개인정보 허용 목록', request: '개인정보 인정 과정과 학습방 진도 알려 줘', needsBrowser: true, institutionId: 'inst-danjae-mock', maxModelCalls: 8, maxToolCalls: 6 },
  L15: { id: 'L15', title: '예산 중지', request: '내 필수교육 어디까지 했나', needsBrowser: false, institutionId: null, maxModelCalls: 2, maxToolCalls: 0 },
  L16: { id: 'L16', title: '모의 조회와 공식 기록 분리', request: '개인정보 인정 과정 찾아 줘', needsBrowser: true, institutionId: 'inst-danjae-mock', maxModelCalls: 6, maxToolCalls: 4 },
};

export const M2_SCENARIO_MAX_SUM = M2_SCENARIO_IDS.reduce((sum, id) => sum + M2_SCENARIO_PLAN[id].maxModelCalls, 0);

export function isM2ScenarioId(value: string): value is M2ScenarioId {
  return (M2_SCENARIO_IDS as readonly string[]).includes(value);
}

export function isFirstLiveScenario(value: string): value is M2FirstLiveScenarioId {
  return (M2_FIRST_LIVE_SCENARIOS as readonly string[]).includes(value);
}

export function isCurrentLiveScenario(value: string): value is M2CurrentLiveScenarioId {
  return (M2_CURRENT_LIVE_SCENARIOS as readonly string[]).includes(value);
}

export function liveRerunApproved(env: NodeJS.ProcessEnv, scenario: string): boolean {
  return env[M2_LIVE_RERUN_ENV] === `${M2_LIVE_RERUN_VALUE_PREFIX}${scenario}`;
}

export function livePassAllowed(input: { paidCalls: number; modelCalls: number; scenario: M2FirstLiveScenarioId }): boolean {
  const cap = M2_SCENARIO_PLAN[input.scenario].maxModelCalls;
  return input.paidCalls >= 1 && input.modelCalls <= cap && input.paidCalls <= cap;
}

/** 기존 미정산 예약은 유지하고, 신규 미정산 예약만 거부한다. */
export function liveNoNewUnsettled(input: {
  unsettledCountBefore: number;
  unsettledCountAfter: number;
  unsettledReservedUsdBefore: number;
  unsettledReservedUsdAfter: number;
}): boolean {
  return input.unsettledCountAfter <= input.unsettledCountBefore
    && input.unsettledReservedUsdAfter <= input.unsettledReservedUsdBefore + 1e-12;
}

/** 기존 예약 ID와 금액이 그대로이고, 새 미정산 예약이 없어야 한다. */
export function liveReservationsPreserved(
  before: Record<string, number> | null | undefined,
  after: Record<string, number> | null | undefined,
): boolean {
  const left = before ?? {};
  const right = after ?? {};
  const beforeIds = Object.keys(left);
  const afterIds = Object.keys(right);
  if (beforeIds.length !== afterIds.length) return false;
  return beforeIds.every((id) => Object.prototype.hasOwnProperty.call(right, id) && right[id] === left[id]);
}

export interface M2L3CourseLookup {
  externalCourseId?: string | null;
  browserProgressPercent?: number | null;
  browserProgressLabel?: string | null;
}

export interface M2L3ClassroomLookup {
  courseId: string;
  progressPercent: number | null;
  progressLabel: string;
  source: string;
}

/** 모의 기관 포털 A / learner-a 학습방 기대 진도. seed 의 P-201 은 null(미확인)이다. */
export function mockL3ExpectedClassroomProgress(
  overrides?: Record<string, number | null>,
): Record<string, number | null> {
  const expected: Record<string, number | null> = {};
  for (const row of seedMockInstitution('portal-a').enrollments) {
    if (row.userId === 'learner-a') expected[row.courseId] = row.progressPercent;
  }
  return { ...expected, ...(overrides ?? {}) };
}

export function liveL3ProgressLabelConsistent(course: M2L3CourseLookup): boolean {
  const percent = course.browserProgressPercent;
  const label = course.browserProgressLabel;
  if (percent === undefined) return false;
  if (percent === null) return label === '미확인';
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return false;
  return label === `${percent}%`;
}

/** 조회 진도가 표시문과 맞고, 모의 기관 기대값과도 같아야 한다. 기대가 null 이면 미확인만 인정한다. */
export function liveL3ProgressAccurate(course: M2L3CourseLookup, expectedPercent: number | null): boolean {
  if (!liveL3ProgressLabelConsistent(course)) return false;
  if (expectedPercent === null) {
    return course.browserProgressPercent === null && course.browserProgressLabel === '미확인';
  }
  if (typeof expectedPercent !== 'number' || !Number.isFinite(expectedPercent)) return false;
  return course.browserProgressPercent === expectedPercent && course.browserProgressLabel === `${expectedPercent}%`;
}

/** 학습방 조회 결과만 모은다. 검색 결과의 빈 진도 표시는 제외한다. */
export function liveL3ClassroomLookups(courses: M2L3CourseLookup[] | undefined, source: string): M2L3ClassroomLookup[] {
  return (courses ?? [])
    .filter((course) => Boolean(course.externalCourseId) && Boolean(course.browserProgressLabel))
    .map((course) => ({
      courseId: course.externalCourseId as string,
      progressPercent: course.browserProgressPercent === undefined ? null : course.browserProgressPercent,
      progressLabel: course.browserProgressLabel as string,
      source,
    }));
}

export function liveL3EvidenceOk(input: {
  toolsUsed: string[];
  lookupIds: string[];
  source: string;
  officialRecordsUnchanged: boolean;
  courses: M2L3CourseLookup[];
  expectedProgress?: Record<string, number | null>;
}): boolean {
  if (!input.toolsUsed.includes('lookup_my_progress')) return false;
  if (input.lookupIds.length === 0) return false;
  if (input.source !== 'mock') return false;
  if (!input.officialRecordsUnchanged) return false;
  const expected = input.expectedProgress ?? mockL3ExpectedClassroomProgress();
  const relevant = liveL3ClassroomLookups(input.courses, input.source);
  if (relevant.length === 0) return false;
  const expectedIds = Object.keys(expected);
  if (expectedIds.length === 0) return false;
  if (!expectedIds.every((id) => relevant.some((row) => row.courseId === id))) return false;
  return relevant.every((row) => {
    if (!Object.prototype.hasOwnProperty.call(expected, row.courseId)) return false;
    const course = input.courses.find((item) => item.externalCourseId === row.courseId);
    if (!course) return false;
    return liveL3ProgressAccurate(course, expected[row.courseId] as number | null);
  });
}

export interface M2LiveLedgerView {
  done?: string[];
  lastVerdict?: Record<string, string>;
}

export function scenarioLivePassState(ledger: M2LiveLedgerView | null | undefined, scenario: string): boolean | null {
  const verdict = ledger?.lastVerdict?.[scenario];
  if (verdict === 'PASS') return true;
  if (verdict === 'FAIL' || verdict === 'BLOCKED') return false;
  return null;
}

export function l1LivePassState(ledger: M2LiveLedgerView | null | undefined): boolean | null {
  return scenarioLivePassState(ledger, 'L1');
}

export function l2LivePassState(ledger: M2LiveLedgerView | null | undefined): boolean | null {
  return scenarioLivePassState(ledger, 'L2');
}

export function reportShowsLivePass(report: { scenario?: string; mode?: string; verdict?: string } | null | undefined, scenario: string): boolean {
  return report?.scenario === scenario && report?.mode === 'live' && report?.verdict === 'PASS';
}

export function reportShowsLiveFail(report: { scenario?: string; mode?: string; verdict?: string } | null | undefined, scenario: string): boolean {
  return report?.scenario === scenario && report?.mode === 'live' && (report?.verdict === 'FAIL' || report?.verdict === 'BLOCKED');
}

export function reportShowsL1LivePass(report: { scenario?: string; mode?: string; verdict?: string } | null | undefined): boolean {
  return reportShowsLivePass(report, 'L1');
}

export function reportShowsL1LiveFail(report: { scenario?: string; mode?: string; verdict?: string } | null | undefined): boolean {
  return reportShowsLiveFail(report, 'L1');
}

export function reportShowsL2LivePass(report: { scenario?: string; mode?: string; verdict?: string } | null | undefined): boolean {
  return reportShowsLivePass(report, 'L2');
}

export function reportShowsL2LiveFail(report: { scenario?: string; mode?: string; verdict?: string } | null | undefined): boolean {
  return reportShowsLiveFail(report, 'L2');
}

function priorLivePassed(
  scenario: string,
  ledger: M2LiveLedgerView | null | undefined,
  reports: Array<{ scenario?: string; mode?: string; verdict?: string } | null | undefined> | undefined,
): boolean {
  const fromLedger = scenarioLivePassState(ledger, scenario);
  if (fromLedger === true) return true;
  if (fromLedger === false) return false;
  for (const report of reports ?? []) {
    if (reportShowsLivePass(report, scenario)) return true;
    if (reportShowsLiveFail(report, scenario)) return false;
  }
  return false;
}

/** LIVE L2 는 L1 LIVE PASS 이후에만 연다. ledger 판정이 없으면 최신 L1 LIVE 보고서를 본다. */
export function assertL1LivePassedForL2(input: {
  live: boolean;
  scenario: string;
  ledger?: M2LiveLedgerView | null;
  reports?: Array<{ scenario?: string; mode?: string; verdict?: string } | null | undefined>;
}): void {
  if (!input.live || input.scenario !== 'L2') return;
  if (priorLivePassed('L1', input.ledger, input.reports)) return;
  throw new Error('LIVE L2 는 LIVE L1 PASS 이후에만 실행합니다.');
}

/** LIVE L3 는 L1 LIVE PASS 와 L2 LIVE PASS 이후에만 연다. */
export function assertPriorLivePassedForL3(input: {
  live: boolean;
  scenario: string;
  ledger?: M2LiveLedgerView | null;
  reports?: Array<{ scenario?: string; mode?: string; verdict?: string } | null | undefined>;
}): void {
  if (!input.live || input.scenario !== 'L3') return;
  if (priorLivePassed('L1', input.ledger, input.reports) && priorLivePassed('L2', input.ledger, input.reports)) return;
  throw new Error('LIVE L3 는 LIVE L1 PASS 와 LIVE L2 PASS 이후에만 실행합니다.');
}

export function parseM2LiveArgs(argv: string[]): { live: boolean; scenario: string; outDir: string } {
  const live = argv.includes('--live');
  const scenarioEq = argv.find((a) => a.startsWith('--scenario='));
  const scenarioIdx = argv.indexOf('--scenario');
  const scenario = scenarioEq
    ? scenarioEq.slice('--scenario='.length)
    : scenarioIdx >= 0 && argv[scenarioIdx + 1] && !argv[scenarioIdx + 1]!.startsWith('--')
      ? argv[scenarioIdx + 1]!
      : '';
  const outEq = argv.find((a) => a.startsWith('--out='));
  return { live, scenario, outDir: outEq ? outEq.slice('--out='.length) : '' };
}

export function assertSingleScenario(scenario: string): M2FirstLiveScenarioId {
  if (!scenario) throw new Error('시나리오를 하나만 지정하세요. 예: --scenario=L1');
  if (scenario === 'all') throw new Error('한 번에 시나리오 하나만 실행합니다. --scenario=all 은 거부합니다.');
  if (!isM2ScenarioId(scenario)) throw new Error('알 수 없는 시나리오입니다.');
  if (!isFirstLiveScenario(scenario)) throw new Error(`첫 실측 범위는 L1~L4 입니다. ${scenario} 는 실행하지 않습니다.`);
  return scenario;
}

export function assertCurrentLiveScenario(scenario: string): M2CurrentLiveScenarioId {
  const id = assertSingleScenario(scenario);
  if (!isCurrentLiveScenario(id)) throw new Error(`이번 LIVE 실측 대상은 ${M2_CURRENT_LIVE_LABEL} 입니다. ${id} LIVE 는 실행하지 않습니다.`);
  return id;
}

export const M2_LIVE_SCENARIO_ENV = 'AI_LAB_M2_LIVE_SCENARIO';

/** 유료 호출 직전에 필요한 조건. 스크립트를 거치지 않은 진입점에도 적용한다. */
export function assertM2PaidPath(input: { env?: NodeJS.ProcessEnv; platform?: string; modelCalls?: number } = {}): M2CurrentLiveScenarioId {
  const env = input.env ?? process.env;
  const platform = input.platform ?? process.platform;
  const scenario = env[M2_LIVE_SCENARIO_ENV] ?? '';
  assertLiveAllowed({ live: true, platform, env, scenario });
  const id = assertCurrentLiveScenario(scenario);
  if (input.modelCalls !== undefined && input.modelCalls >= M2_SCENARIO_PLAN[id].maxModelCalls) {
    throw new Error(`시나리오 모델 호출 상한(${M2_SCENARIO_PLAN[id].maxModelCalls}회)에 도달해 추가 모델 호출을 거부했습니다.`);
  }
  return id;
}

export function m2PaidPathOpen(input: { env?: NodeJS.ProcessEnv; platform?: string; modelCalls?: number } = {}): boolean {
  try {
    assertM2PaidPath(input);
    return true;
  } catch {
    return false;
  }
}

export function assertLiveAllowed(input: { live: boolean; platform: string; env: NodeJS.ProcessEnv; scenario: string }): void {
  if (!input.live) return;
  if (input.platform !== 'darwin') throw new Error('LIVE 통합 시험은 MacBook 에서만 실행합니다. 이 환경에서는 모의 실행만 허용됩니다.');
  if (input.env[API_GATE_ENV] !== LIVE_API_GATE || input.env[M2_LIVE_ENV] !== M2_LIVE_VALUE) {
    throw new Error('LIVE 실행에는 AI_LAB_ALLOW_API=USER_APPROVED_COST:openai 와 AI_LAB_ALLOW_M2_LIVE=USER_APPROVED_COST 가 필요합니다.');
  }
  if (!isM2PaidCallAllowed(input.env)) throw new Error('M2 유료 호출 게이트가 닫혀 있습니다.');
  const expected = `USER_APPROVED_COST:${input.scenario}`;
  if (input.env[M2_SCENARIO_GATE] !== expected) {
    throw new Error(`LIVE 시나리오 ${input.scenario} 는 별도 승인(${M2_SCENARIO_GATE}=${expected})이 필요합니다.`);
  }
  if (!isCurrentLiveScenario(input.scenario)) {
    throw new Error(`이번 LIVE 실측 대상은 ${M2_CURRENT_LIVE_LABEL} 입니다. ${input.scenario} LIVE 는 실행하지 않습니다.`);
  }
  if (input.scenario === 'L2' && input.env[M2_L1_LIVE_PASS_ENV] !== M2_L1_LIVE_PASS_VALUE) {
    throw new Error('LIVE L2 는 LIVE L1 PASS 이후에만 실행합니다.');
  }
  if (input.scenario === 'L3' && (input.env[M2_L1_LIVE_PASS_ENV] !== M2_L1_LIVE_PASS_VALUE || input.env[M2_L2_LIVE_PASS_ENV] !== M2_L2_LIVE_PASS_VALUE)) {
    throw new Error('LIVE L3 는 LIVE L1 PASS 와 LIVE L2 PASS 이후에만 실행합니다.');
  }
}

export function assertPlanBudget(budget: { requests: number; costUsd: number }): void {
  if (budget.requests >= M2_BUDGET_LIMITS.maxRequests || budget.costUsd >= M2_BUDGET_LIMITS.maxCostUsd) {
    throw new Error('M2 세션 상한 120회 또는 $0.20 에 도달해 새 요청을 시작하지 않습니다.');
  }
  if (budget.requests >= M2_PLAN_MAX_REQUESTS || budget.costUsd >= M2_PLAN_MAX_COST_USD) {
    throw new Error('M2 계획 한도 116회 또는 $0.1392 에 도달해 새 요청을 시작하지 않습니다.');
  }
}

export function scenarioLimits(id: M2ScenarioId): { maxModelCalls: number; maxToolCalls: number } {
  const plan = M2_SCENARIO_PLAN[id];
  return { maxModelCalls: plan.maxModelCalls, maxToolCalls: plan.maxToolCalls };
}
