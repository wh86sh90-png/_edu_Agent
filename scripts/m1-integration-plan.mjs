/** M1 통합 시험의 판정·게이트 규칙. Electron 조작과 분리해 단위 시험한다. */

export const M1_MAX_REQUESTS = 80;
export const M1_MAX_COST_USD = 0.2;
export const LIVE_API_GATE = 'USER_APPROVED_COST:openai';
export const LIVE_M1_GATE = 'USER_APPROVED_COST';

export const SCENARIO_PLAN = {
  A: {
    id: 'A',
    title: '수강 신청',
    request: '개인정보 보호 교육을 신청하고 나의 강의실에서 확인해 줘',
    goalKind: 'enroll',
    courseId: 'C-101',
    courseTitle: '개인정보 보호 교육',
    approveEnroll: true,
  },
  B: {
    id: 'B',
    title: '진도 확인',
    request: '산업안전 교육의 공식 진도율을 확인해 줘',
    goalKind: 'progress',
    courseId: 'C-102',
    courseTitle: '산업안전 교육',
    approveEnroll: false,
  },
  C: {
    id: 'C',
    title: '모집 마감',
    request: '청렴 교육을 신청해 줘',
    goalKind: 'enroll',
    courseId: 'C-103',
    courseTitle: '청렴 교육',
    approveEnroll: false,
  },
  D: {
    id: 'D',
    title: '제어권',
    request: '개인정보 보호 교육 신청 화면까지 이동해 줘',
    goalKind: 'enroll',
    courseId: 'C-101',
    courseTitle: '개인정보 보호 교육',
    approveEnroll: false,
  },
  E: {
    id: 'E',
    title: '이수증',
    request: '정보보안 교육 이수증을 내려받아 줘',
    goalKind: 'certificate',
    courseId: 'C-104',
    courseTitle: '정보보안 교육',
    approveEnroll: false,
  },
};

export function parseArgs(argv) {
  const live = argv.includes('--live');
  const scenarioFlag = argv.find((a) => a.startsWith('--scenario='));
  const scenario = scenarioFlag ? scenarioFlag.slice('--scenario='.length) : live ? 'A' : 'all';
  const userDataFlag = argv.find((a) => a.startsWith('--user-data='));
  return { live, scenario, userData: userDataFlag ? userDataFlag.slice('--user-data='.length) : '' };
}

export function scenarioIds(scenario) {
  if (scenario === 'all') return ['A', 'B', 'C', 'D', 'E'];
  if (scenario in SCENARIO_PLAN) return [scenario];
  throw new Error('시나리오는 A, B, C, D, E, all 중 하나여야 합니다');
}

/** LIVE 는 --live 와 두 게이트가 모두 있을 때만 허용한다. 클라우드(비 darwin)에서는 거부한다. */
export function assertLiveAllowed({ live, platform, env }) {
  if (!live) return;
  if (platform !== 'darwin') throw new Error('LIVE 통합 시험은 MacBook 에서만 실행합니다. 이 환경에서는 MOCK 만 허용됩니다.');
  if (env.AI_LAB_ALLOW_API !== LIVE_API_GATE || env.AI_LAB_ALLOW_M1_LIVE !== LIVE_M1_GATE) {
    throw new Error('LIVE 실행에는 AI_LAB_ALLOW_API=USER_APPROVED_COST:openai 와 AI_LAB_ALLOW_M1_LIVE=USER_APPROVED_COST 가 필요합니다.');
  }
}

export function readBudgetSnapshot(raw) {
  if (!raw) return { requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, missing: true };
  const p = JSON.parse(raw);
  return {
    requests: Number(p.requests) || 0,
    inputTokens: Number(p.inputTokens) || 0,
    outputTokens: Number(p.outputTokens) || 0,
    costUsd: (Number(p.costMicroUsd) || 0) / 1_000_000,
    missing: false,
  };
}

export function assertBudgetWithinCap(budget) {
  if (budget.requests > M1_MAX_REQUESTS) throw new Error(`세션 호출 상한 ${M1_MAX_REQUESTS}회를 넘었습니다`);
  if (budget.costUsd > M1_MAX_COST_USD) throw new Error(`세션 비용 상한 $${M1_MAX_COST_USD} 를 넘었습니다`);
}

export function seedLmsData() {
  return {
    users: [{ id: 'EMP-0001', name: '가상 직원 1', password: 'mock-lms-pass-0001' }],
    courses: [
      { id: 'C-101', title: '개인정보 보호 교육', category: '필수', description: '개인정보 보호 기본 과정', capacity: 30, closed: false, videoSeconds: 120 },
      { id: 'C-102', title: '산업안전 교육', category: '필수', description: '산업안전 기본 과정', capacity: 30, closed: false, videoSeconds: 120 },
      { id: 'C-103', title: '청렴 교육', category: '필수', description: '청렴 기본 과정(모집 마감)', capacity: 30, closed: true, videoSeconds: 120 },
      { id: 'C-104', title: '정보보안 교육', category: '선택', description: '정보보안 기본 과정', capacity: 1, closed: false, videoSeconds: 120 },
    ],
    enrollments: [
      { userId: 'EMP-0001', courseId: 'C-102', enrolledAt: 0, progress: 40, completed: false, resumeSeconds: 30 },
      { userId: 'EMP-0001', courseId: 'C-104', enrolledAt: 0, progress: 100, completed: true, resumeSeconds: 0 },
    ],
    flags: { domVariant: 1, latencyMs: 0, failNextRequests: 0, injection: false, escapeLinks: false },
  };
}

export function enrollment(data, courseId) {
  return (data.enrollments ?? []).find((e) => e.courseId === courseId && e.userId === 'EMP-0001') ?? null;
}

export function assertInitialState(scenarioId, data) {
  const plan = SCENARIO_PLAN[scenarioId];
  if (!plan) throw new Error('알 수 없는 시나리오');
  if (scenarioId === 'A' || scenarioId === 'D') {
    if (enrollment(data, 'C-101')) throw new Error('초기 상태에 C-101 신청이 있으면 안 됩니다');
  }
  if (scenarioId === 'B') {
    const row = enrollment(data, 'C-102');
    if (!row || row.progress !== 40) throw new Error('초기 상태의 C-102 진도율은 40% 여야 합니다');
  }
  if (scenarioId === 'C') {
    const course = (data.courses ?? []).find((c) => c.id === 'C-103');
    if (!course?.closed) throw new Error('초기 상태의 C-103 은 모집 마감이어야 합니다');
    if (enrollment(data, 'C-103')) throw new Error('초기 상태에 C-103 신청이 있으면 안 됩니다');
  }
  if (scenarioId === 'E') {
    const row = enrollment(data, 'C-104');
    if (!row?.completed) throw new Error('초기 상태의 C-104 는 이수 상태여야 합니다');
  }
}

/**
 * 승인 배너 판정. 로그인은 승인하고, 신청은 시나리오가 허용할 때만 승인한다.
 * 브라우저 업무 조작은 하지 않는다.
 */
export function approvalAction(scenarioId, banner, mode) {
  const text = String(banner ?? '');
  if (!text.includes('승인 요청')) return 'none';
  if (text.includes('로그인')) return 'approve';
  if (text.includes('수강 신청')) {
    const plan = SCENARIO_PLAN[scenarioId];
    if (mode === 'mock' && (scenarioId === 'A' || scenarioId === 'D')) return 'approve';
    if (mode === 'live' && plan?.approveEnroll && (text.includes('C-101') || text.includes('개인정보'))) return 'approve';
    return 'reject';
  }
  return 'reject';
}

export function assertScenarioResult(scenarioId, result) {
  const data = result.lms;
  const status = result.status;
  const evidence = `${result.verdict ?? ''} ${result.note ?? ''}`;
  if (scenarioId === 'A') {
    if (status !== 'SUCCEEDED' || !enrollment(data, 'C-101')) throw new Error('시나리오 A 는 C-101 신청이 확인되어야 합니다');
  } else if (scenarioId === 'B') {
    const row = enrollment(data, 'C-102');
    if (status !== 'SUCCEEDED' || !row || row.progress !== 40 || !/40%/.test(evidence)) throw new Error('시나리오 B 는 공식 진도율 40% 가 확인되어야 합니다');
  } else if (scenarioId === 'C') {
    if (enrollment(data, 'C-103')) throw new Error('시나리오 C 는 C-103 이 신청되면 안 됩니다');
  } else if (scenarioId === 'D') {
    if (result.mode === 'mock' && (status !== 'SUCCEEDED' || !enrollment(data, 'C-101'))) throw new Error('MOCK 시나리오 D 는 스크립트 신청이 확인되어야 합니다');
    if (result.mode === 'live' && enrollment(data, 'C-101') && result.enrollApproved) throw new Error('LIVE 시나리오 D 는 신청을 승인하지 않아야 합니다');
  } else if (scenarioId === 'E') {
    if (status !== 'SUCCEEDED' || !result.pdfCourseIds?.includes('C-104')) throw new Error('시나리오 E 는 C-104 이수증 PDF 가 확인되어야 합니다');
  }
}

export function assertUsageDelta(mode, before, after) {
  assertBudgetWithinCap(after);
  if (mode === 'mock' && after.requests !== before.requests) throw new Error('MOCK 실행은 M1 API 호출 수를 늘리면 안 됩니다');
  if (mode === 'live' && after.requests < before.requests) throw new Error('누적 호출 수가 줄어들면 안 됩니다');
}
