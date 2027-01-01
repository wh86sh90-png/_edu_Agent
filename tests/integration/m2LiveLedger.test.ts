import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { M1_BUDGET_FILE, M2_BUDGET_FILE } from '../../src/main/m2/budget';
import { runM2LiveScenario } from '../../src/main/m2/liveRunner';
import { M2MockOpenAiServer } from '../helpers/m2MockOpenAi';

function realLabDir(): string {
  const root = process.platform === 'darwin'
    ? join(homedir(), 'Library', 'Application Support', 'ai-provider-test-lab')
    : join(homedir(), '.config', 'ai-provider-test-lab');
  return join(root, 'lab');
}

function snap(path: string): Buffer | null {
  return existsSync(path) ? readFileSync(path) : null;
}

function loopbackRequestHost(host: string): boolean {
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host);
}

const LIVE_ENV = {
  AI_LAB_ALLOW_API: 'USER_APPROVED_COST:openai',
  AI_LAB_ALLOW_M2_LIVE: 'USER_APPROVED_COST',
  AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L1',
};

describe('M2 MOCK 과 LIVE ledger 분리', () => {
  const server = new M2MockOpenAiServer();
  let dir: string;
  const realM1 = join(realLabDir(), M1_BUDGET_FILE);
  const realM2 = join(realLabDir(), M2_BUDGET_FILE);
  let realBefore: { m1: Buffer | null; m2: Buffer | null };

  beforeAll(async () => {
    await server.start();
  });
  afterAll(async () => {
    await server.stop();
  });
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'm2-live-ledger-'));
    realBefore = { m1: snap(realM1), m2: snap(realM2) };
    server.requests = 0;
    server.hosts.length = 0;
  });
  afterEach(async () => {
    expect(snap(realM1)?.equals(realBefore.m1 ?? Buffer.alloc(0)) ?? realBefore.m1 === null).toBe(true);
    expect(snap(realM2)?.equals(realBefore.m2 ?? Buffer.alloc(0)) ?? realBefore.m2 === null).toBe(true);
    await rm(dir, { recursive: true, force: true });
  });

  it('MOCK L1 PASS 이후 LIVE L1 은 MOCK 기록 때문에 막히지 않는다', async () => {
    const outDir = join(dir, 'out');
    const mock = await runM2LiveScenario({
      live: false,
      scenario: 'L1',
      workDir: dir,
      outDir,
      m1BudgetPath: realM1,
      m2BudgetPath: realM2,
    });
    expect(mock.verdict).toBe('PASS');
    expect(mock.paidCalls).toBe(0);
    expect(existsSync(join(outDir, 'ledger-mock.json'))).toBe(true);

    const liveBudget = join(dir, 'lab', 'temp-live-budget.json');
    const liveLedgerPath = join(dir, 'lab', 'm2-live-run-ledger.json');
    const live = await runM2LiveScenario({
      live: true,
      scenario: 'L1',
      workDir: join(dir, 'live-work'),
      outDir,
      platform: 'darwin',
      env: LIVE_ENV,
      m1BudgetPath: realM1,
      m2BudgetPath: liveBudget,
      openAiBaseUrl: server.baseUrl,
      loadKey: async () => server.expectedKey,
      liveLedgerPath,
    });
    expect(live.verdict).toBe('PASS');
    expect(live.requests).toBeGreaterThan(0);
    expect(live.paidCalls).toBeGreaterThan(0);
    expect(live.costUsd).toBeGreaterThan(0);
    expect(live.m1BudgetUnchanged).toBe(true);
    expect(live.m2BudgetAccumulated).toBe(true);
    expect(live.electronExited).toBe(true);
    expect(live.gateClosedAfter).toBe(true);
    expect(live.budgetDelta.matchesReport).toBe(true);
    expect(existsSync(liveLedgerPath)).toBe(true);
    expect(existsSync(join(outDir, 'ledger-live.json'))).toBe(false);
    expect(server.hosts.every((host) => loopbackRequestHost(host))).toBe(true);
    const finalBudget = JSON.parse(readFileSync(liveBudget, 'utf8')) as { requests: number; inputTokens: number; outputTokens: number; costMicroUsd: number };
    expect(finalBudget.requests).toBe(live.budgetDelta.requestsAfter);
    expect(finalBudget.inputTokens).toBe(live.budgetDelta.inputTokensAfter);
    expect(finalBudget.outputTokens).toBe(live.budgetDelta.outputTokensAfter);
    expect(finalBudget.costMicroUsd).toBe(Math.round(live.budgetDelta.costAfter * 1_000_000));
    expect(live.requests).toBe(live.budgetDelta.requestDelta);
    expect(live.inputTokens).toBe(live.budgetDelta.inputTokensAfter - live.budgetDelta.inputTokensBefore);
    expect(live.outputTokens).toBe(live.budgetDelta.outputTokensAfter - live.budgetDelta.outputTokensBefore);

    const otherOut = join(dir, 'out-other');
    await expect(runM2LiveScenario({
      live: true,
      scenario: 'L1',
      workDir: join(dir, 'live-work-2'),
      outDir: otherOut,
      platform: 'darwin',
      env: LIVE_ENV,
      m2BudgetPath: liveBudget,
      openAiBaseUrl: server.baseUrl,
      liveLedgerPath,
      loadKey: async () => {
        throw new Error('중복 LIVE 에서 키를 읽으면 안 됩니다');
      },
    })).rejects.toThrow(/다시 실행하지/);
    expect(existsSync(join(otherOut, 'L1-live-refused.json'))).toBe(true);
    const refused = JSON.parse(readFileSync(join(otherOut, 'L1-live-refused.json'), 'utf8')) as { verdict: string; paidCalls: number };
    expect(refused.verdict).toBe('BLOCKED');
    expect(refused.paidCalls).toBe(0);
  });

  it('LIVE FAIL 이후에도 재실행 승인 없이는 다시 실행하지 않는다', async () => {
    const liveLedgerPath = join(dir, 'lab', 'm2-live-run-ledger.json');
    const liveBudget = join(dir, 'lab', 'temp-live-budget.json');
    await runM2LiveScenario({
      live: true,
      scenario: 'L1',
      workDir: join(dir, 'live-fail'),
      outDir: join(dir, 'out-fail'),
      platform: 'darwin',
      env: LIVE_ENV,
      m1BudgetPath: realM1,
      m2BudgetPath: liveBudget,
      openAiBaseUrl: server.baseUrl,
      liveLedgerPath,
      loadKey: async () => 'wrong-key-000000000000000000',
    }).catch(() => undefined);
    const failed = JSON.parse(readFileSync(join(dir, 'out-fail', 'L1-live.json'), 'utf8')) as { verdict: string };
    expect(failed.verdict).toBe('FAIL');
    const ledger = JSON.parse(readFileSync(liveLedgerPath, 'utf8')) as { done: string[] };
    expect(ledger.done).toContain('L1');
    await expect(runM2LiveScenario({
      live: true,
      scenario: 'L1',
      workDir: join(dir, 'live-fail-2'),
      outDir: join(dir, 'out-fail-2'),
      platform: 'darwin',
      env: LIVE_ENV,
      m2BudgetPath: liveBudget,
      openAiBaseUrl: server.baseUrl,
      liveLedgerPath,
      loadKey: async () => {
        throw new Error('FAIL 이후 재실행에서 키를 읽으면 안 됩니다');
      },
    })).rejects.toThrow(/다시 실행하지/);
  });

  it('LIVE 잠금이 있으면 동시 실행을 호출 전에 거부한다', async () => {
    const liveLedgerPath = join(dir, 'lab', 'm2-live-run-ledger.json');
    mkdirSync(join(dir, 'lab'), { recursive: true });
    writeFileSync(`${liveLedgerPath}.lock`, '');
    await expect(runM2LiveScenario({
      live: true,
      scenario: 'L1',
      workDir: join(dir, 'live-lock'),
      outDir: join(dir, 'out-lock'),
      platform: 'darwin',
      env: LIVE_ENV,
      liveLedgerPath,
      loadKey: async () => {
        throw new Error('잠긴 LIVE 에서 키를 읽으면 안 됩니다');
      },
    })).rejects.toThrow(/이미 실행 중/);
    expect(server.requests).toBe(0);
  });

  it('LIVE L2 는 L1 PASS 없이 호출 전에 거부한다', async () => {
    await expect(runM2LiveScenario({
      live: true,
      scenario: 'L2',
      workDir: dir,
      outDir: join(dir, 'out-l2'),
      platform: 'darwin',
      env: { ...LIVE_ENV, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L2' },
      liveLedgerPath: join(dir, 'lab', 'm2-live-run-ledger.json'),
      loadKey: async () => {
        throw new Error('L2 LIVE 에서 키를 읽으면 안 됩니다');
      },
    })).rejects.toThrow(/L1 PASS/);
    expect(server.requests).toBe(0);
  });

  it('LIVE L3 는 L1+L2 PASS 없이 호출 전에 거부한다', async () => {
    await expect(runM2LiveScenario({
      live: true,
      scenario: 'L3',
      workDir: dir,
      outDir: join(dir, 'out-l3'),
      platform: 'darwin',
      env: { ...LIVE_ENV, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L3' },
      liveLedgerPath: join(dir, 'lab', 'm2-live-run-ledger.json'),
      loadKey: async () => {
        throw new Error('L3 LIVE 에서 키를 읽으면 안 됩니다');
      },
    })).rejects.toThrow(/L1 PASS 와 LIVE L2 PASS/);
    expect(server.requests).toBe(0);
  });

  it('LIVE L3 는 L1 PASS 만으로는 호출 전에 거부한다', async () => {
    const liveLedgerPath = join(dir, 'lab', 'm2-live-run-ledger.json');
    mkdirSync(join(dir, 'lab'), { recursive: true });
    writeFileSync(liveLedgerPath, JSON.stringify({ running: null, done: ['L1'], lastVerdict: { L1: 'PASS' } }));
    await expect(runM2LiveScenario({
      live: true,
      scenario: 'L3',
      workDir: dir,
      outDir: join(dir, 'out-l3-l1-only'),
      platform: 'darwin',
      env: { ...LIVE_ENV, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L3' },
      liveLedgerPath,
      loadKey: async () => {
        throw new Error('L2 PASS 없는 L3 LIVE 에서 키를 읽으면 안 됩니다');
      },
    })).rejects.toThrow(/L1 PASS 와 LIVE L2 PASS/);
    expect(server.requests).toBe(0);
  });

  it('LIVE L4 는 이번 실측 대상이 아니라 호출 전에 거부한다', async () => {
    await expect(runM2LiveScenario({
      live: true,
      scenario: 'L4',
      workDir: dir,
      outDir: join(dir, 'out-l4'),
      platform: 'darwin',
      env: { ...LIVE_ENV, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L4' },
      liveLedgerPath: join(dir, 'lab', 'm2-live-run-ledger.json'),
      loadKey: async () => {
        throw new Error('L4 LIVE 에서 키를 읽으면 안 됩니다');
      },
    })).rejects.toThrow(/L1·L2·L3/);
    expect(server.requests).toBe(0);
  });

  it('리눅스 LIVE L3 는 호출 전에 거부한다', async () => {
    await expect(runM2LiveScenario({
      live: true,
      scenario: 'L3',
      workDir: dir,
      outDir: join(dir, 'out-l3-linux'),
      platform: 'linux',
      env: { ...LIVE_ENV, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L3' },
      liveLedgerPath: join(dir, 'lab', 'm2-live-run-ledger.json'),
      loadKey: async () => {
        throw new Error('리눅스 L3 LIVE 에서 키를 읽으면 안 됩니다');
      },
    })).rejects.toThrow(/MacBook/);
    expect(server.requests).toBe(0);
  });

  it('MOCK L3 는 유료 호출 없이 학습방 진도를 확인하고 미확인과 공식 실적을 구분한다', async () => {
    const outDir = join(dir, 'out-mock-l3');
    const report = await runM2LiveScenario({
      live: false,
      scenario: 'L3',
      workDir: dir,
      outDir,
      m1BudgetPath: realM1,
      m2BudgetPath: realM2,
    });
    expect(report.verdict).toBe('PASS');
    expect(report.paidCalls).toBe(0);
    expect(report.requests).toBe(0);
    expect(report.toolsUsed).toContain('lookup_my_progress');
    expect(report.evidenceSummary).toMatch(/학습방 진도/);
    expect(report.verificationKind).toBe('mock-only');
    expect(report.liveL3Verification).toBe('NOT TESTED');
    expect(report.mockL3Verification).toBe('PASS');
    expect(report.classroomLookups).toEqual([
      { courseId: 'P-201', progressPercent: null, progressLabel: '미확인', source: 'mock' },
    ]);
    const written = JSON.parse(readFileSync(join(outDir, 'L3-mock.json'), 'utf8')) as {
      liveL3Verification: string;
      classroomLookups: Array<{ courseId: string; progressPercent: number | null; progressLabel: string; source: string }>;
    };
    expect(written.liveL3Verification).toBe('NOT TESTED');
    expect(written.classroomLookups?.[0]).toEqual({
      courseId: 'P-201',
      progressPercent: null,
      progressLabel: '미확인',
      source: 'mock',
    });
  });

  it('MOCK L3 확인된 0% 는 미확인과 다른 모의 사례로 판정한다', async () => {
    const outDir = join(dir, 'out-mock-l3-zero');
    const report = await runM2LiveScenario({
      live: false,
      scenario: 'L3',
      workDir: dir,
      outDir,
      m1BudgetPath: realM1,
      m2BudgetPath: realM2,
      mockClassroomProgressForTest: { courseId: 'P-201', progressPercent: 0 },
    });
    expect(report.verdict).toBe('PASS');
    expect(report.paidCalls).toBe(0);
    expect(report.verificationKind).toBe('mock-only');
    expect(report.liveL3Verification).toBe('NOT TESTED');
    expect(report.mockL3Verification).toBe('PASS');
    expect(report.classroomLookups).toEqual([
      { courseId: 'P-201', progressPercent: 0, progressLabel: '0%', source: 'mock' },
    ]);
  });

  it('MOCK L2 는 유료 호출 없이 검색 근거와 P-201 연결을 확인한다', async () => {
    const outDir = join(dir, 'out-mock-l2');
    const report = await runM2LiveScenario({
      live: false,
      scenario: 'L2',
      workDir: dir,
      outDir,
      m1BudgetPath: realM1,
      m2BudgetPath: realM2,
    });
    expect(report.verdict).toBe('PASS');
    expect(report.paidCalls).toBe(0);
    expect(report.requests).toBe(0);
    expect(report.toolsUsed).toContain('search_recognized_courses');
    expect(report.evidenceSummary).toMatch(/P-201/);
  });

  it('LIVE L1 PASS 이후 모의 응답 L2 는 검색·연결을 확인하고 기존 미정산 예약을 유지한다', async () => {
    const liveLedgerPath = join(dir, 'lab', 'm2-live-run-ledger.json');
    const liveBudget = join(dir, 'lab', 'temp-live-budget.json');
    mkdirSync(join(dir, 'lab'), { recursive: true });
    writeFileSync(liveBudget, JSON.stringify({
      version: 1,
      requests: 4,
      catalogRequests: 0,
      costMicroUsd: 824,
      inputTokens: 1365,
      outputTokens: 122,
      unsettled: 1,
      reservations: { leftover: 624 },
    }));
    const liveL1 = await runM2LiveScenario({
      live: true,
      scenario: 'L1',
      workDir: join(dir, 'live-l1'),
      outDir: join(dir, 'out-l1'),
      platform: 'darwin',
      env: LIVE_ENV,
      m1BudgetPath: realM1,
      m2BudgetPath: liveBudget,
      openAiBaseUrl: server.baseUrl,
      loadKey: async () => server.expectedKey,
      liveLedgerPath,
    });
    expect(liveL1.verdict).toBe('PASS');
    const afterL1 = JSON.parse(readFileSync(liveBudget, 'utf8')) as { unsettled: number; reservations: Record<string, number> };
    expect(afterL1.unsettled).toBe(1);
    expect(afterL1.reservations.leftover).toBe(624);

    const liveL2 = await runM2LiveScenario({
      live: true,
      scenario: 'L2',
      workDir: join(dir, 'live-l2'),
      outDir: join(dir, 'out-l2-pass'),
      platform: 'darwin',
      env: { ...LIVE_ENV, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L2' },
      m1BudgetPath: realM1,
      m2BudgetPath: liveBudget,
      openAiBaseUrl: server.baseUrl,
      loadKey: async () => server.expectedKey,
      liveLedgerPath,
    });
    expect(liveL2.verdict).toBe('PASS');
    expect(liveL2.paidCalls).toBeGreaterThan(0);
    expect(liveL2.toolsUsed).toContain('search_recognized_courses');
    expect(liveL2.budgetDelta.unsettledCountAfter).toBe(1);
    const afterL2 = JSON.parse(readFileSync(liveBudget, 'utf8')) as { unsettled: number; reservations: Record<string, number> };
    expect(afterL2.unsettled).toBe(1);
    expect(afterL2.reservations.leftover).toBe(624);
    expect(server.hosts.every((host) => loopbackRequestHost(host))).toBe(true);
  });

  it('LIVE L1·L2 PASS 이후 모의 응답 L3 는 학습방 진도를 확인하고 기존 미정산 예약을 유지한다', async () => {
    const liveLedgerPath = join(dir, 'lab', 'm2-live-run-ledger.json');
    const liveBudget = join(dir, 'lab', 'temp-live-budget.json');
    mkdirSync(join(dir, 'lab'), { recursive: true });
    writeFileSync(liveLedgerPath, JSON.stringify({ running: null, done: ['L1', 'L2'], lastVerdict: { L1: 'PASS', L2: 'PASS' } }));
    writeFileSync(liveBudget, JSON.stringify({
      version: 1,
      requests: 6,
      catalogRequests: 0,
      costMicroUsd: 954,
      inputTokens: 2348,
      outputTokens: 182,
      unsettled: 1,
      reservations: { leftover: 624 },
    }));
    const liveL3 = await runM2LiveScenario({
      live: true,
      scenario: 'L3',
      workDir: join(dir, 'live-l3'),
      outDir: join(dir, 'out-l3-pass'),
      platform: 'darwin',
      env: { ...LIVE_ENV, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L3' },
      m1BudgetPath: realM1,
      m2BudgetPath: liveBudget,
      openAiBaseUrl: server.baseUrl,
      loadKey: async () => server.expectedKey,
      liveLedgerPath,
    });
    expect(liveL3.verdict).toBe('PASS');
    expect(liveL3.paidCalls).toBeGreaterThan(0);
    expect(liveL3.toolsUsed).toContain('lookup_my_progress');
    expect(liveL3.modelCalls).toBeLessThanOrEqual(5);
    const afterL3 = JSON.parse(readFileSync(liveBudget, 'utf8')) as { unsettled: number; reservations: Record<string, number> };
    expect(afterL3.unsettled).toBe(1);
    expect(afterL3.reservations.leftover).toBe(624);
    expect(Object.keys(afterL3.reservations)).toEqual(['leftover']);
    expect(server.hosts.every((host) => loopbackRequestHost(host))).toBe(true);
  });

  it('LIVE L3 는 신규 미정산 예약이 있으면 PASS 하지 않는다', async () => {
    const liveLedgerPath = join(dir, 'lab', 'm2-live-run-ledger.json');
    const liveBudget = join(dir, 'lab', 'temp-live-budget.json');
    mkdirSync(join(dir, 'lab'), { recursive: true });
    writeFileSync(liveLedgerPath, JSON.stringify({ running: null, done: ['L1', 'L2'], lastVerdict: { L1: 'PASS', L2: 'PASS' } }));
    writeFileSync(liveBudget, JSON.stringify({
      version: 1,
      requests: 6,
      catalogRequests: 0,
      costMicroUsd: 954,
      inputTokens: 2348,
      outputTokens: 182,
      unsettled: 1,
      reservations: { leftover: 624 },
    }));
    server.omitUsage = true;
    try {
      const liveL3 = await runM2LiveScenario({
        live: true,
        scenario: 'L3',
        workDir: join(dir, 'live-l3-unsettled'),
        outDir: join(dir, 'out-l3-unsettled'),
        platform: 'darwin',
        env: { ...LIVE_ENV, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L3' },
        m1BudgetPath: realM1,
        m2BudgetPath: liveBudget,
        openAiBaseUrl: server.baseUrl,
        loadKey: async () => server.expectedKey,
        liveLedgerPath,
      });
      expect(liveL3.verdict).toBe('FAIL');
      expect(liveL3.evidenceSummary).toMatch(/신규 미정산/);
      const after = JSON.parse(readFileSync(liveBudget, 'utf8')) as { unsettled: number; reservations: Record<string, number> };
      expect(after.unsettled).toBeGreaterThan(1);
      expect(after.reservations.leftover).toBe(624);
    } finally {
      server.omitUsage = false;
    }
  });

  it('LIVE L3 는 기존 미정산 예약 ID 또는 금액이 바뀌면 PASS 하지 않는다', async () => {
    const liveLedgerPath = join(dir, 'lab', 'm2-live-run-ledger.json');
    const liveBudget = join(dir, 'lab', 'temp-live-budget.json');
    mkdirSync(join(dir, 'lab'), { recursive: true });
    writeFileSync(liveLedgerPath, JSON.stringify({ running: null, done: ['L1', 'L2'], lastVerdict: { L1: 'PASS', L2: 'PASS' } }));
    writeFileSync(liveBudget, JSON.stringify({
      version: 1,
      requests: 6,
      catalogRequests: 0,
      costMicroUsd: 954,
      inputTokens: 2348,
      outputTokens: 182,
      unsettled: 1,
      reservations: { leftover: 624 },
    }));
    const liveL3 = await runM2LiveScenario({
      live: true,
      scenario: 'L3',
      workDir: join(dir, 'live-l3-changed'),
      outDir: join(dir, 'out-l3-changed'),
      platform: 'darwin',
      env: { ...LIVE_ENV, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L3' },
      m1BudgetPath: realM1,
      m2BudgetPath: liveBudget,
      openAiBaseUrl: server.baseUrl,
      loadKey: async () => server.expectedKey,
      liveLedgerPath,
      mutateBudgetAfterRunForTest: (budgetFile) => {
        const budget = JSON.parse(readFileSync(budgetFile, 'utf8')) as { reservations: Record<string, number> };
        delete budget.reservations.leftover;
        budget.reservations.changed = 624;
        writeFileSync(budgetFile, `${JSON.stringify(budget, null, 2)}\n`);
      },
    });
    expect(liveL3.verdict).toBe('FAIL');
    expect(liveL3.evidenceSummary).toMatch(/예약 ID 또는 금액/);
  });

  it('LIVE L2 는 신규 미정산 예약이 있으면 PASS 하지 않는다', async () => {
    const liveLedgerPath = join(dir, 'lab', 'm2-live-run-ledger.json');
    const liveBudget = join(dir, 'lab', 'temp-live-budget.json');
    mkdirSync(join(dir, 'lab'), { recursive: true });
    writeFileSync(liveLedgerPath, JSON.stringify({ running: null, done: ['L1'], lastVerdict: { L1: 'PASS' } }));
    writeFileSync(liveBudget, JSON.stringify({
      version: 1,
      requests: 4,
      catalogRequests: 0,
      costMicroUsd: 824,
      inputTokens: 1365,
      outputTokens: 122,
      unsettled: 1,
      reservations: { leftover: 624 },
    }));
    server.omitUsage = true;
    try {
      const liveL2 = await runM2LiveScenario({
        live: true,
        scenario: 'L2',
        workDir: join(dir, 'live-l2-unsettled'),
        outDir: join(dir, 'out-l2-unsettled'),
        platform: 'darwin',
        env: { ...LIVE_ENV, AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L2' },
        m1BudgetPath: realM1,
        m2BudgetPath: liveBudget,
        openAiBaseUrl: server.baseUrl,
        loadKey: async () => server.expectedKey,
        liveLedgerPath,
      });
      expect(liveL2.verdict).toBe('FAIL');
      expect(liveL2.evidenceSummary).toMatch(/신규 미정산/);
      const after = JSON.parse(readFileSync(liveBudget, 'utf8')) as { unsettled: number; reservations: Record<string, number> };
      expect(after.unsettled).toBeGreaterThan(1);
      expect(after.reservations.leftover).toBe(624);
    } finally {
      server.omitUsage = false;
    }
  });
});
