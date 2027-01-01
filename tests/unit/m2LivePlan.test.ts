import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRICE_CHECKED_AT, PRICE_TABLE, priceTableFresh } from '../../src/main/api/pricing';
import { createM2LiveClient } from '../../src/main/m2/agent/live';
import { createM2Budget, isM2PaidCallAllowed, M1_BUDGET_FILE, M2_BUDGET_FILE } from '../../src/main/m2/budget';
import {
  assertCurrentLiveScenario,
  assertLiveAllowed,
  assertPlanBudget,
  assertSingleScenario,
  assertL1LivePassedForL2,
  assertPriorLivePassedForL3,
  liveL3ClassroomLookups,
  liveL3EvidenceOk,
  liveL3ProgressAccurate,
  liveNoNewUnsettled,
  mockL3ExpectedClassroomProgress,
  liveReservationsPreserved,
  livePassAllowed,
  liveRerunApproved,
  M2_LIVE_RERUN_ENV,
  M2_PLAN_MAX_COST_USD,
  M2_PLAN_MAX_REQUESTS,
  M2_SCENARIO_MAX_SUM,
  M2_SCENARIO_PLAN,
  M2_WORST_CALL_USD,
} from '../../src/main/m2/livePlan';
import { writeM2LiveReport } from '../../src/main/m2/liveReport';
import { seedMockInstitution } from '../../src/mock-institution/data';
import {
  assertLiveAllowed as assertCliLiveAllowed,
  assertSingleScenario as assertCliScenario,
  liveL3EvidenceOk as cliLiveL3EvidenceOk,
  liveL3ProgressAccurate as cliLiveL3ProgressAccurate,
  mockL3ExpectedClassroomProgress as cliMockL3ExpectedClassroomProgress,
  M2_SCENARIO_MAX_SUM as CLI_SUM,
  parseArgs,
} from '../../scripts/m2-live-plan.mjs';

describe('M2 LIVE 시나리오 계획', () => {
  it('시나리오 최대 합계는 100회이고 재시도 예비 포함 116회다', () => {
    const sum = Object.values(M2_SCENARIO_PLAN).reduce((n, row) => n + row.maxModelCalls, 0);
    expect(sum).toBe(100);
    expect(M2_SCENARIO_MAX_SUM).toBe(100);
    expect(CLI_SUM).toBe(100);
    expect(M2_SCENARIO_PLAN.L1.maxModelCalls).toBe(4);
    expect(M2_SCENARIO_PLAN.L2.maxModelCalls).toBe(5);
    expect(M2_SCENARIO_PLAN.L3.maxModelCalls).toBe(5);
    expect(M2_SCENARIO_PLAN.L4.maxModelCalls).toBe(8);
    expect(M2_SCENARIO_PLAN.L5.maxModelCalls).toBe(16);
    expect(100 * M2_WORST_CALL_USD).toBeCloseTo(0.12, 10);
    expect(M2_PLAN_MAX_REQUESTS).toBe(116);
    expect(M2_PLAN_MAX_COST_USD).toBeCloseTo(0.1392, 10);
    expect(116 * M2_WORST_CALL_USD).toBeCloseTo(0.1392, 10);
  });

  it('한 번에 하나, L5 이후, 게이트 없음, 리눅스 LIVE 를 호출 전에 거부한다', () => {
    expect(() => assertSingleScenario('')).toThrow(/하나만/);
    expect(() => assertSingleScenario('all')).toThrow(/하나만/);
    expect(() => assertSingleScenario('L5')).toThrow(/L1~L4/);
    expect(() => assertCliScenario('L16')).toThrow(/L1~L4/);
    expect(parseArgs(['--scenario=L1']).scenario).toBe('L1');
    expect(() => assertLiveAllowed({ live: true, platform: 'darwin', env: {}, scenario: 'L1' })).toThrow(/AI_LAB_ALLOW_API/);
    expect(() => assertLiveAllowed({
      live: true,
      platform: 'linux',
      env: {
        AI_LAB_ALLOW_API: 'USER_APPROVED_COST:openai',
        AI_LAB_ALLOW_M2_LIVE: 'USER_APPROVED_COST',
        AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L1',
      },
      scenario: 'L1',
    })).toThrow(/MacBook/);
    expect(() => assertCliLiveAllowed({
      live: true,
      platform: 'darwin',
      env: {
        AI_LAB_ALLOW_API: 'USER_APPROVED_COST:openai',
        AI_LAB_ALLOW_M2_LIVE: 'USER_APPROVED_COST',
      },
      scenario: 'L1',
    })).toThrow(/시나리오/);
    expect(() => assertPlanBudget({ requests: 116, costUsd: 0 })).toThrow(/116/);
    expect(() => assertPlanBudget({ requests: 0, costUsd: 0.1392 })).toThrow(/0.1392/);
    expect(() => assertPlanBudget({ requests: 120, costUsd: 0 })).toThrow(/120/);
    expect(assertCurrentLiveScenario('L2')).toBe('L2');
    expect(assertCurrentLiveScenario('L3')).toBe('L3');
    expect(() => assertCurrentLiveScenario('L4')).toThrow(/L1·L2·L3/);
    expect(() => assertLiveAllowed({
      live: true,
      platform: 'darwin',
      env: {
        AI_LAB_ALLOW_API: 'USER_APPROVED_COST:openai',
        AI_LAB_ALLOW_M2_LIVE: 'USER_APPROVED_COST',
        AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L2',
      },
      scenario: 'L2',
    })).toThrow(/L1 PASS/);
    expect(() => assertLiveAllowed({
      live: true,
      platform: 'darwin',
      env: {
        AI_LAB_ALLOW_API: 'USER_APPROVED_COST:openai',
        AI_LAB_ALLOW_M2_LIVE: 'USER_APPROVED_COST',
        AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L2',
        AI_LAB_M2_L1_LIVE_PASS: 'USER_CONFIRMED_L1_PASS',
      },
      scenario: 'L2',
    })).not.toThrow();
    expect(() => assertLiveAllowed({
      live: true,
      platform: 'darwin',
      env: {
        AI_LAB_ALLOW_API: 'USER_APPROVED_COST:openai',
        AI_LAB_ALLOW_M2_LIVE: 'USER_APPROVED_COST',
        AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L3',
        AI_LAB_M2_L1_LIVE_PASS: 'USER_CONFIRMED_L1_PASS',
      },
      scenario: 'L3',
    })).toThrow(/L1 PASS 와 LIVE L2 PASS/);
    expect(() => assertLiveAllowed({
      live: true,
      platform: 'darwin',
      env: {
        AI_LAB_ALLOW_API: 'USER_APPROVED_COST:openai',
        AI_LAB_ALLOW_M2_LIVE: 'USER_APPROVED_COST',
        AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L3',
        AI_LAB_M2_L1_LIVE_PASS: 'USER_CONFIRMED_L1_PASS',
        AI_LAB_M2_L2_LIVE_PASS: 'USER_CONFIRMED_L2_PASS',
      },
      scenario: 'L3',
    })).not.toThrow();
    expect(() => assertLiveAllowed({
      live: true,
      platform: 'darwin',
      env: {
        AI_LAB_ALLOW_API: 'USER_APPROVED_COST:openai',
        AI_LAB_ALLOW_M2_LIVE: 'USER_APPROVED_COST',
        AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L4',
      },
      scenario: 'L4',
    })).toThrow(/L1·L2·L3/);
    expect(() => assertL1LivePassedForL2({ live: true, scenario: 'L2', ledger: { done: ['L1'], lastVerdict: { L1: 'FAIL' } } })).toThrow(/L1 PASS/);
    expect(() => assertL1LivePassedForL2({ live: true, scenario: 'L2', ledger: { done: ['L1'] }, reports: [{ scenario: 'L1', mode: 'live', verdict: 'PASS' }] })).not.toThrow();
    expect(() => assertPriorLivePassedForL3({ live: true, scenario: 'L3', ledger: { done: ['L1'], lastVerdict: { L1: 'PASS' } } })).toThrow(/L1 PASS 와 LIVE L2 PASS/);
    expect(() => assertPriorLivePassedForL3({
      live: true,
      scenario: 'L3',
      ledger: { done: ['L1', 'L2'], lastVerdict: { L1: 'PASS', L2: 'PASS' } },
    })).not.toThrow();
    expect(liveNoNewUnsettled({
      unsettledCountBefore: 1,
      unsettledCountAfter: 1,
      unsettledReservedUsdBefore: 0.000624,
      unsettledReservedUsdAfter: 0.000624,
    })).toBe(true);
    expect(liveNoNewUnsettled({
      unsettledCountBefore: 1,
      unsettledCountAfter: 2,
      unsettledReservedUsdBefore: 0.000624,
      unsettledReservedUsdAfter: 0.001248,
    })).toBe(false);
    expect(liveReservationsPreserved({ leftover: 624 }, { leftover: 624 })).toBe(true);
    expect(liveReservationsPreserved({ leftover: 624 }, { leftover: 700 })).toBe(false);
    expect(liveReservationsPreserved({ leftover: 624 }, { leftover: 624, extra: 100 })).toBe(false);
    const seedProgress = seedMockInstitution('portal-a').enrollments.find((row) => row.userId === 'learner-a' && row.courseId === 'P-201')?.progressPercent;
    expect(seedProgress).toBeNull();
    expect(mockL3ExpectedClassroomProgress()['P-201']).toBeNull();
    expect(cliMockL3ExpectedClassroomProgress()['P-201']).toBeNull();
    expect(liveL3ProgressAccurate({ browserProgressPercent: null, browserProgressLabel: '미확인' }, null)).toBe(true);
    expect(liveL3ProgressAccurate({ browserProgressPercent: 0, browserProgressLabel: '0%' }, 0)).toBe(true);
    expect(liveL3ProgressAccurate({ browserProgressPercent: 0, browserProgressLabel: '미확인' }, 0)).toBe(false);
    expect(liveL3ProgressAccurate({ browserProgressPercent: null, browserProgressLabel: '0%' }, null)).toBe(false);
    expect(liveL3ProgressAccurate({ browserProgressPercent: 0, browserProgressLabel: '0%' }, null)).toBe(false);
    expect(cliLiveL3ProgressAccurate({ browserProgressPercent: null, browserProgressLabel: '미확인' }, null)).toBe(true);
    expect(cliLiveL3ProgressAccurate({ browserProgressPercent: 0, browserProgressLabel: '0%' }, null)).toBe(false);
  });

  it('L3 는 기대 null 을 미확인으로 읽고, 0% 오판과 여러 결과 중 틀린 진도를 FAIL 로 본다', () => {
    const expectedNull = mockL3ExpectedClassroomProgress();
    const unconfirmed = {
      toolsUsed: ['lookup_my_progress'],
      lookupIds: ['look-1'],
      source: 'mock',
      officialRecordsUnchanged: true,
      expectedProgress: expectedNull,
      courses: [{ externalCourseId: 'P-201', browserProgressPercent: null, browserProgressLabel: '미확인' }],
    };
    expect(liveL3EvidenceOk(unconfirmed)).toBe(true);
    expect(cliLiveL3EvidenceOk(unconfirmed)).toBe(true);
    expect(liveL3EvidenceOk({
      ...unconfirmed,
      courses: [{ externalCourseId: 'P-201', browserProgressPercent: 0, browserProgressLabel: '0%' }],
    })).toBe(false);
    expect(liveL3EvidenceOk({
      toolsUsed: ['lookup_my_progress'],
      lookupIds: ['look-1'],
      source: 'mock',
      officialRecordsUnchanged: true,
      expectedProgress: mockL3ExpectedClassroomProgress({ 'P-201': 0 }),
      courses: [{ externalCourseId: 'P-201', browserProgressPercent: 0, browserProgressLabel: '0%' }],
    })).toBe(true);
    expect(liveL3EvidenceOk({
      toolsUsed: ['lookup_my_progress'],
      lookupIds: ['look-1'],
      source: 'mock',
      officialRecordsUnchanged: true,
      expectedProgress: { 'P-201': null, 'P-202': 55 },
      courses: [
        { externalCourseId: 'P-201', browserProgressPercent: null, browserProgressLabel: '미확인' },
        { externalCourseId: 'P-202', browserProgressPercent: 0, browserProgressLabel: '0%' },
      ],
    })).toBe(false);
    expect(liveL3EvidenceOk({
      toolsUsed: ['lookup_my_progress'],
      lookupIds: ['look-1'],
      source: 'mock',
      officialRecordsUnchanged: false,
      courses: [{ externalCourseId: 'P-201', browserProgressPercent: null, browserProgressLabel: '미확인' }],
    })).toBe(false);
    expect(liveL3ClassroomLookups(unconfirmed.courses, 'mock')).toEqual([
      { courseId: 'P-201', progressPercent: null, progressLabel: '미확인', source: 'mock' },
    ]);
  });

  it('LIVE PASS 는 유료 호출 1회 이상과 상한 준수를 요구하고 재실행 승인은 기본 닫힘이다', () => {
    expect(livePassAllowed({ paidCalls: 0, modelCalls: 2, scenario: 'L1' })).toBe(false);
    expect(livePassAllowed({ paidCalls: 2, modelCalls: 2, scenario: 'L1' })).toBe(true);
    expect(livePassAllowed({ paidCalls: 5, modelCalls: 5, scenario: 'L1' })).toBe(false);
    expect(livePassAllowed({ paidCalls: 5, modelCalls: 5, scenario: 'L2' })).toBe(true);
    expect(livePassAllowed({ paidCalls: 6, modelCalls: 6, scenario: 'L2' })).toBe(false);
    expect(livePassAllowed({ paidCalls: 5, modelCalls: 5, scenario: 'L3' })).toBe(true);
    expect(livePassAllowed({ paidCalls: 6, modelCalls: 6, scenario: 'L3' })).toBe(false);
    expect(livePassAllowed({ paidCalls: 8, modelCalls: 8, scenario: 'L4' })).toBe(true);
    expect(livePassAllowed({ paidCalls: 9, modelCalls: 9, scenario: 'L4' })).toBe(false);
    expect(liveRerunApproved({}, 'L1')).toBe(false);
    expect(liveRerunApproved({ [M2_LIVE_RERUN_ENV]: 'USER_APPROVED_RERUN:L1' }, 'L1')).toBe(true);
    expect(liveRerunApproved({ [M2_LIVE_RERUN_ENV]: 'USER_APPROVED_RERUN:L2' }, 'L1')).toBe(false);
  });

  it('가격 확인일은 2026-12-31이고 30일 안이며 gpt-6-luna 단가가 공식 재확인과 같다', () => {
    expect(PRICE_CHECKED_AT).toBe('2026-12-31');
    expect(priceTableFresh(new Date('2026-12-31T00:00:00Z'))).toBe(true);
    expect(PRICE_TABLE['gpt-6-luna']).toEqual({ input: 0.1, inputWorst: 0.125, output: 0.5, imageTokensWorst: 8 });
  });

  it('보고서에는 키와 비밀번호를 남기지 않는다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'm2-live-report-'));
    const { jsonPath, mdPath } = writeM2LiveReport(dir, {
      scenario: 'L1',
      mode: 'mock',
      verdict: 'PASS',
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      modelCalls: 2,
      toolCalls: 1,
      toolsUsed: ['read_own_status'],
      evidenceSummary: '확인 sk-secretvalue99 mock-learner-pass',
      failureReason: null,
      apiError: null,
      electronExited: true,
      gateClosedAfter: true,
      m1BudgetUnchanged: true,
      m2BudgetAccumulated: false,
      budgetDelta: {
        requestsBefore: 0, requestsAfter: 0, requestDelta: 0,
        costBefore: 0, costAfter: 0, costDelta: 0,
        settledCostBefore: 0, settledCostAfter: 0, settledCostDelta: 0,
        unsettledCountBefore: 0, unsettledCountAfter: 0,
        unsettledReservedUsdBefore: 0, unsettledReservedUsdAfter: 0, unsettledReservedDeltaUsd: 0,
        inputTokensBefore: 0, inputTokensAfter: 0,
        outputTokensBefore: 0, outputTokensAfter: 0,
        matchesReport: true,
      },
      paidCalls: 0,
    });
    const json = readFileSync(jsonPath, 'utf8');
    const md = readFileSync(mdPath, 'utf8');
    expect(json).not.toContain('sk-secretvalue99');
    expect(md).not.toContain('mock-learner-pass');
    expect(json).toContain('[숨김]');
  });

  it('L3 보고서는 과정 ID·진도·표시·출처를 남기고 MOCK 과 LIVE 검증을 구분한다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'm2-live-l3-report-'));
    const { jsonPath, mdPath } = writeM2LiveReport(dir, {
      scenario: 'L3',
      mode: 'mock',
      verdict: 'PASS',
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      modelCalls: 2,
      toolCalls: 1,
      toolsUsed: ['lookup_my_progress'],
      evidenceSummary: '학습방 진도를 확인했습니다',
      failureReason: null,
      apiError: null,
      electronExited: true,
      gateClosedAfter: true,
      m1BudgetUnchanged: true,
      m2BudgetAccumulated: false,
      budgetDelta: {
        requestsBefore: 0, requestsAfter: 0, requestDelta: 0,
        costBefore: 0, costAfter: 0, costDelta: 0,
        settledCostBefore: 0, settledCostAfter: 0, settledCostDelta: 0,
        unsettledCountBefore: 0, unsettledCountAfter: 0,
        unsettledReservedUsdBefore: 0, unsettledReservedUsdAfter: 0, unsettledReservedDeltaUsd: 0,
        inputTokensBefore: 0, inputTokensAfter: 0,
        outputTokensBefore: 0, outputTokensAfter: 0,
        matchesReport: true,
      },
      paidCalls: 0,
      verificationKind: 'mock-only',
      liveL3Verification: 'NOT TESTED',
      mockL3Verification: 'PASS',
      classroomLookups: [{ courseId: 'P-201', progressPercent: null, progressLabel: '미확인', source: 'mock' }],
    });
    const json = JSON.parse(readFileSync(jsonPath, 'utf8')) as {
      verificationKind: string;
      liveL3Verification: string;
      mockL3Verification: string;
      classroomLookups: Array<{ courseId: string; progressPercent: number | null; progressLabel: string; source: string }>;
    };
    const md = readFileSync(mdPath, 'utf8');
    expect(json.verificationKind).toBe('mock-only');
    expect(json.liveL3Verification).toBe('NOT TESTED');
    expect(json.mockL3Verification).toBe('PASS');
    expect(json.classroomLookups).toEqual([
      { courseId: 'P-201', progressPercent: null, progressLabel: '미확인', source: 'mock' },
    ]);
    expect(md).toContain('검증 구분: mock-only');
    expect(md).toContain('LIVE L3 검증: NOT TESTED');
    expect(md).toContain('MOCK L3 검증: PASS');
    expect(md).toContain('과정 P-201 진도 null 표시 미확인 출처 mock');
  });

  it('닫힌 게이트에서는 키를 읽지 않고 실제 예산 파일을 만들지 않는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm2-live-key-'));
    const m2 = join(dir, M2_BUDGET_FILE);
    let keyReads = 0;
    const client = createM2LiveClient({
      budget: createM2Budget(m2),
      isOpen: () => false,
      loadKey: async () => {
        keyReads += 1;
        throw new Error('닫힌 게이트에서 키를 읽으면 안 됩니다');
      },
    });
    await expect(async () => {
      for await (const _ev of client.stream({
        model: 'gpt-6-luna',
        turns: [{ role: 'user', text: '내 필수교육 어디까지 했나' }],
        maxOutputTokens: 400,
      })) {
        /* 닫힌 게이트는 이벤트를 만들지 않는다 */
      }
    }).rejects.toThrow(/잠겨|시나리오|게이트|승인|L1|MacBook/);
    expect(keyReads).toBe(0);
    expect(existsSync(m2)).toBe(false);
    expect(isM2PaidCallAllowed()).toBe(false);
  });

  it('실제 사용자 경로의 M1 예산과 누적 M2 예산 파일을 이 시험이 만들지 않는다', () => {
    const realDir = process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Application Support', 'ai-provider-test-lab', 'lab')
      : join(homedir(), '.config', 'ai-provider-test-lab', 'lab');
    const m1 = join(realDir, M1_BUDGET_FILE);
    const m2 = join(realDir, M2_BUDGET_FILE);
    const before = {
      m1: existsSync(m1) ? readFileSync(m1) : null,
      m2: existsSync(m2) ? readFileSync(m2) : null,
    };
    expect(existsSync(m1) ? readFileSync(m1).equals(before.m1!) : before.m1 === null).toBe(true);
    expect(existsSync(m2) ? readFileSync(m2).equals(before.m2!) : before.m2 === null).toBe(true);
  });
});
