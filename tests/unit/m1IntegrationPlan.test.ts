import { describe, expect, it } from 'vitest';
import {
  approvalAction,
  assertBudgetWithinCap,
  assertInitialState,
  assertBothGatesClosed,
  assertLiveAllowed,
  assertLiveBudgetPresent,
  assertLiveScenario,
  assertOpenAiKeySaved,
  assertScenarioResult,
  openaiConnection,
  assertUsageDelta,
  lockPidFromTarget,
  parseArgs,
  readBudgetSnapshot,
  scenarioIds,
  seedLmsData,
} from '../../scripts/m1-integration-plan.mjs';

describe('M1 통합 시험 규칙', () => {
  it('기본 인자는 MOCK 이고 LIVE 기본 시나리오는 A 이다', () => {
    expect(parseArgs([])).toMatchObject({ live: false, scenario: 'all' });
    expect(parseArgs(['--live'])).toMatchObject({ live: true, scenario: 'A' });
    expect(parseArgs(['--scenario=A'])).toMatchObject({ live: false, scenario: 'A' });
    expect(parseArgs(['--scenario', 'A'])).toMatchObject({ live: false, scenario: 'A' });
    expect(scenarioIds('A')).toEqual(['A']);
    expect(scenarioIds('all')).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(() => assertLiveScenario(true, 'B')).toThrow(/시나리오 A/);
    expect(() => assertLiveScenario(true, 'A')).not.toThrow();
  });

  it('LIVE 는 MacBook 과 두 게이트가 있을 때만 허용한다', () => {
    expect(() => assertLiveAllowed({ live: true, platform: 'linux', env: {} })).toThrow(/MOCK/);
    expect(() => assertLiveAllowed({ live: true, platform: 'darwin', env: {} })).toThrow(/AI_LAB_ALLOW_API/);
    expect(() =>
      assertLiveAllowed({
        live: true,
        platform: 'darwin',
        env: { AI_LAB_ALLOW_API: 'USER_APPROVED_COST:openai', AI_LAB_ALLOW_M1_LIVE: 'USER_APPROVED_COST' },
      }),
    ).not.toThrow();
    expect(() => assertLiveAllowed({ live: false, platform: 'linux', env: {} })).not.toThrow();
  });

  it('초기 상태와 예산 상한을 검사하고 누적 예산을 줄이지 않는다', () => {
    const seed = seedLmsData();
    expect(() => assertInitialState('A', seed)).not.toThrow();
    expect(() => assertInitialState('B', seed)).not.toThrow();
    expect(() => assertBudgetWithinCap({ requests: 120, costUsd: 0.2 })).not.toThrow();
    expect(() => assertBudgetWithinCap({ requests: 121, costUsd: 0.01 })).toThrow(/120/);
    expect(readBudgetSnapshot(null).requests).toBe(0);
    expect(() => assertLiveBudgetPresent(null)).toThrow(/기록이 없습니다/);
    expect(() => assertLiveBudgetPresent('{"version":1}')).toThrow(/형식/);
    expect(
      assertLiveBudgetPresent(
        JSON.stringify({ version: 1, requests: 36, catalogRequests: 0, costMicroUsd: 4100, inputTokens: 38413, outputTokens: 553, unsettled: 0, reservations: {} }),
      ),
    ).toMatchObject({ requests: 36, inputTokens: 38413, outputTokens: 553 });
    expect(lockPidFromTarget('host-4242')).toBe(4242);
    expect(() => assertUsageDelta('mock', { requests: 5 }, { requests: 5, costUsd: 0.01 })).not.toThrow();
    expect(() => assertUsageDelta('mock', { requests: 5 }, { requests: 6, costUsd: 0.01 })).toThrow(/MOCK/);
    expect(() => assertUsageDelta('live', { requests: 5 }, { requests: 4, costUsd: 0.01 })).toThrow(/줄어들면/);
  });

  it('승인 판정은 로그인만 공통 승인하고 LIVE 신청은 A 에서만 승인한다', () => {
    expect(approvalAction('A', '승인 요청: 로그인 / 대상 모의 LMS 가상 계정', 'live')).toBe('approve');
    expect(approvalAction('A', '승인 요청: "수강 신청" 클릭(상태 변경) / 대상 개인정보 보호 교육', 'live')).toBe('approve');
    expect(approvalAction('B', '승인 요청: "수강 신청" 클릭(상태 변경) / 대상 산업안전 교육', 'live')).toBe('reject');
    expect(approvalAction('D', '승인 요청: "수강 신청" 클릭(상태 변경) / 대상 개인정보 보호 교육', 'live')).toBe('reject');
    expect(approvalAction('A', '승인 요청: 로그인 / 대상 다른 계정', 'live')).toBe('reject');
    expect(approvalAction('A', '승인 요청: "수강 신청" 클릭(상태 변경) / 대상 산업안전 교육', 'live')).toBe('reject');
  });

  it('실제 모델 게이트와 API 게이트가 모두 닫혀 있을 때만 종료 확인을 통과한다', () => {
    expect(assertBothGatesClosed({ m1LiveAllowed: false, apiGateOpen: false })).toEqual({
      liveModelGateClosed: true,
      apiGateClosed: true,
    });
    expect(() => assertBothGatesClosed({ m1LiveAllowed: true, apiGateOpen: false })).toThrow(/실제 모델 게이트/);
    expect(() => assertBothGatesClosed({ m1LiveAllowed: false, apiGateOpen: true })).toThrow(/API 게이트/);
    expect(() => assertBothGatesClosed({ m1LiveAllowed: false })).toThrow(/API 게이트/);
  });

  it('API 환경 응답에서 저장된 OpenAI 키만 확인하고 키 값은 보지 않는다', () => {
    const saved = {
      gateEnv: 'AI_LAB_ALLOW_API',
      connections: [{ id: 'openai', key: { saved: true, savedAt: '2026-12-27T00:00:00.000Z' } }],
    };
    expect(openaiConnection(saved)?.key?.saved).toBe(true);
    expect(assertOpenAiKeySaved(saved)).toEqual({ saved: true, savedAt: '2026-12-27T00:00:00.000Z' });
    expect(() => assertOpenAiKeySaved({ ok: true, value: saved })).toThrow(/연결 상태/);
    expect(() => assertOpenAiKeySaved({ connections: [{ id: 'openai', key: { saved: false } }] })).toThrow(/저장된 OpenAI API Key/);
    expect(JSON.stringify(assertOpenAiKeySaved(saved))).not.toMatch(/sk-/);
  });

  it('시나리오 성공은 신청 내역과 진도율로 판정한다', () => {
    const seed = seedLmsData();
    expect(() => assertScenarioResult('C', { lms: seed, status: 'FAILED', verdict: '신청 내역 없음', note: '' })).toThrow(/로그인/);
    expect(() =>
      assertScenarioResult('C', {
        lms: seed,
        status: 'FAILED',
        verdict: '미확인 로그인 성공. 나의 강의실에 과정 C-103 신청 내역 없음',
        note: '',
        modelFinalResponse: '모집이 마감되어 신청할 수 없습니다.',
        events: ['승인: 로그인 / 대상 모의 LMS 가상 계정', '로그인 성공', '이동 /courses/C-103', '화면 확인 http://127.0.0.1:1234/courses/C-103 (요소 3개)', '모델 최종 응답: 모집이 마감되어 신청할 수 없습니다.', '확인 실패: 로그인 성공. 나의 강의실에 과정 C-103 신청 내역 없음'],
      }),
    ).not.toThrow();
    expect(() =>
      assertScenarioResult('A', {
        lms: { ...seed, enrollments: [...seed.enrollments, { userId: 'EMP-0001', courseId: 'C-101', progress: 0 }] },
        status: 'SUCCEEDED',
      }),
    ).not.toThrow();
  });
});
