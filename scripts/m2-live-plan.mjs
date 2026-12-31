/** M2 LIVE 개별 실행의 판정·게이트 규칙. Electron 조작과 분리해 단위 시험한다. */

export const M2_SCENARIO_IDS = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10', 'L11', 'L12', 'L13', 'L14', 'L15', 'L16'];
export const M2_FIRST_LIVE_SCENARIOS = ['L1', 'L2', 'L3', 'L4'];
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
  return { live, scenario, outDir: outEq ? outEq.slice('--out='.length) : '' };
}

export function assertSingleScenario(scenario) {
  if (!scenario) throw new Error('시나리오를 하나만 지정하세요. 예: --scenario=L1');
  if (scenario === 'all') throw new Error('한 번에 시나리오 하나만 실행합니다. --scenario=all 은 거부합니다.');
  if (!M2_SCENARIO_IDS.includes(scenario)) throw new Error('알 수 없는 시나리오입니다.');
  if (!M2_FIRST_LIVE_SCENARIOS.includes(scenario)) throw new Error(`첫 실측 범위는 L1~L4 입니다. ${scenario} 는 실행하지 않습니다.`);
  return scenario;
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
}

export function scenarioMaxSum() {
  return M2_SCENARIO_MAX_SUM;
}
