import { existsSync, readFileSync } from 'node:fs';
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
    });
    expect(live.verdict).toBe('PASS');
    expect(live.requests).toBeGreaterThan(0);
    expect(live.costUsd).toBeGreaterThan(0);
    expect(live.m1BudgetUnchanged).toBe(true);
    expect(live.m2BudgetAccumulated).toBe(true);
    expect(live.electronExited).toBe(true);
    expect(live.gateClosedAfter).toBe(true);
    expect(existsSync(join(outDir, 'ledger-live.json'))).toBe(true);
    expect(server.hosts.every((host) => host.startsWith('127.0.0.1'))).toBe(true);

    await expect(runM2LiveScenario({
      live: true,
      scenario: 'L1',
      workDir: join(dir, 'live-work-2'),
      outDir,
      platform: 'darwin',
      env: LIVE_ENV,
      m2BudgetPath: liveBudget,
      openAiBaseUrl: server.baseUrl,
      loadKey: async () => {
        throw new Error('중복 LIVE 에서 키를 읽으면 안 됩니다');
      },
    })).rejects.toThrow(/다시 실행하지/);
    expect(existsSync(join(outDir, 'L1-live-refused.json'))).toBe(true);
    const refused = JSON.parse(readFileSync(join(outDir, 'L1-live-refused.json'), 'utf8')) as { verdict: string; paidCalls: number };
    expect(refused.verdict).toBe('BLOCKED');
    expect(refused.paidCalls).toBe(0);
  });
});
