import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OpenAiApiClient, classifyOpenAiApi } from '../../src/main/api/openaiApiClient';
import { worstCaseForBody } from '../../src/main/api/requestCost';
import type { ModelClient } from '../../src/main/api/types';
import { M2EducationAgentEngine } from '../../src/main/m2/agent/engine';
import { M2AppBrowserRuntime } from '../../src/main/m2/browser/appRuntime';
import { createM2Budget, isM2PaidCallAllowed, M1_BUDGET_FILE, M2_BUDGET_FILE, M2_LIVE_MODEL } from '../../src/main/m2/budget';
import { runM2LiveScenario } from '../../src/main/m2/liveRunner';
import { M2Runtime } from '../../src/main/m2/runtime';
import { createApiFetch } from '../../src/main/net/apiFetch';
import { MockApiServer } from '../helpers/mockApiServers';

function realLabDir(): string {
  const root = process.platform === 'darwin'
    ? join(homedir(), 'Library', 'Application Support', 'ai-provider-test-lab')
    : join(homedir(), '.config', 'ai-provider-test-lab');
  return join(root, 'lab');
}

function snap(path: string): Buffer | null {
  return existsSync(path) ? readFileSync(path) : null;
}

const server = new MockApiServer('openai');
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
  dir = await mkdtemp(join(tmpdir(), 'm2-live-run-'));
  realBefore = { m1: snap(realM1), m2: snap(realM2) };
  server.scenario = 'text';
  server.requests.length = 0;
});

afterEach(async () => {
  expect(snap(realM1)?.equals(realBefore.m1 ?? Buffer.alloc(0)) ?? realBefore.m1 === null).toBe(true);
  expect(snap(realM2)?.equals(realBefore.m2 ?? Buffer.alloc(0)) ?? realBefore.m2 === null).toBe(true);
  await rm(dir, { recursive: true, force: true });
});

describe('M2 LIVE 개별 실행 자동 시험', () => {
  it('닫힌 게이트 모의 L1 은 보고서를 남기고 예산 파일과 실제 키를 쓰지 않는다', async () => {
    expect(isM2PaidCallAllowed()).toBe(false);
    const outDir = join(dir, 'out');
    const report = await runM2LiveScenario({
      live: false,
      scenario: 'L1',
      workDir: dir,
      outDir,
      preserveFiles: [realM1, realM2],
      loadKey: async () => {
        throw new Error('모의 실행에서 키를 읽으면 안 됩니다');
      },
    });
    expect(report.verdict).toBe('PASS');
    expect(report.requests).toBe(0);
    expect(report.paidCalls).toBe(0);
    expect(report.gateClosedAfter).toBe(true);
    expect(report.electronExited).toBe(true);
    expect(report.m1BudgetUnchanged).toBe(true);
    expect(report.m2BudgetAccumulated).toBe(false);
    expect(report.budgetDelta.matchesReport).toBe(true);
    expect(report.inputTokens).toBe(report.budgetDelta.inputTokensAfter - report.budgetDelta.inputTokensBefore);
    expect(report.outputTokens).toBe(report.budgetDelta.outputTokensAfter - report.budgetDelta.outputTokensBefore);
    expect(report.toolsUsed).toContain('read_own_status');
    expect(existsSync(join(dir, 'lab', M2_BUDGET_FILE))).toBe(false);
    expect(existsSync(join(outDir, 'L1-mock.json'))).toBe(true);
    expect(existsSync(join(outDir, 'L1-mock.md'))).toBe(true);
    expect(existsSync(join(outDir, 'ledger-mock.json'))).toBe(true);
    expect(existsSync(join(outDir, 'ledger-live.json'))).toBe(false);
    const json = readFileSync(join(outDir, 'L1-mock.json'), 'utf8');
    expect(json).not.toMatch(/sk-/);
    expect(json).not.toContain('mock-learner-pass');
  });

  it('같은 시나리오의 재실행과 실행 중 중복을 호출 전에 거부한다', async () => {
    const outDir = join(dir, 'out');
    await runM2LiveScenario({ live: false, scenario: 'L1', workDir: dir, outDir });
    await expect(runM2LiveScenario({ live: false, scenario: 'L1', workDir: dir, outDir })).rejects.toThrow(/다시 실행하지/);
    writeFileSync(join(outDir, 'ledger-mock.json'), JSON.stringify({ running: 'L2', done: ['L1'] }));
    await expect(runM2LiveScenario({ live: false, scenario: 'L2', workDir: dir, outDir })).rejects.toThrow(/이미 실행 중/);
    expect(existsSync(join(outDir, 'L1-mock-refused.json'))).toBe(true);
    expect(existsSync(join(outDir, 'L2-mock-refused.json'))).toBe(true);
  });

  it('L5 이후와 리눅스 LIVE 는 호출 전에 거부한다', async () => {
    await expect(runM2LiveScenario({ live: false, scenario: 'L5', workDir: dir, outDir: join(dir, 'out') })).rejects.toThrow(/L1~L4/);
    await expect(runM2LiveScenario({
      live: true,
      scenario: 'L1',
      workDir: dir,
      outDir: join(dir, 'out-live'),
      platform: 'linux',
      env: {
        AI_LAB_ALLOW_API: 'USER_APPROVED_COST:openai',
        AI_LAB_ALLOW_M2_LIVE: 'USER_APPROVED_COST',
        AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L1',
      },
      loadKey: async () => {
        throw new Error('거부된 LIVE 에서 키를 읽으면 안 됩니다');
      },
    })).rejects.toThrow(/MacBook/);
    expect(existsSync(join(dir, 'lab', M2_BUDGET_FILE))).toBe(false);
    expect(existsSync(join(dir, 'out', 'L5-mock-refused.json'))).toBe(true);
    expect(existsSync(join(dir, 'out-live', 'L1-live-refused.json'))).toBe(true);
  });

  it('L1 상한 4회에 닿으면 다섯 번째 모델 호출을 거부한다', async () => {
    const runtime = new M2Runtime(dir);
    const browser = new M2AppBrowserRuntime(runtime.service, dir, { headless: true, allowMockPasswordEntry: true });
    let calls = 0;
    const looping: ModelClient = {
      listModels: async () => [{ id: M2_LIVE_MODEL, displayName: M2_LIVE_MODEL }],
      async *stream() {
        calls += 1;
        yield { type: 'completed', text: '', toolCalls: [{ callId: `c${calls}`, name: 'read_own_status', arguments: '{}' }], providerState: null };
      },
    };
    const engine = new M2EducationAgentEngine(runtime.service, browser, looping, { maxModelCalls: 4, maxToolCalls: 8 });
    const learner = await runtime.service.login(11, 'learner1', 'mock-learner-pass');
    const answer = await engine.ask(learner.sessionId, 11, '내 필수교육 어디까지 했나');
    expect(calls).toBe(4);
    expect(answer.modelCalls).toBe(4);
    expect(answer.status).toBe('BUDGET_EXHAUSTED');
    expect(answer.failureReason).toMatch(/4회/);
    await browser.stopAll().catch(() => undefined);
  });

  it('임시 예산 파일에서 예약과 정산이 되고 시나리오 상한 다음 요청은 거부한다', async () => {
    const budgetFile = join(dir, 'lab', M2_BUDGET_FILE);
    const budget = createM2Budget(budgetFile, 4);
    const fetch = createApiFetch({
      vendor: 'openai',
      allowedRemoteHosts: [],
      isOpen: () => true,
      budget,
      classify: classifyOpenAiApi,
      worstCaseMicroUsd: (body) => worstCaseForBody(body, () => new Date('2026-12-31T00:00:00Z')),
      fetchImpl: (url, init) => globalThis.fetch(url, init),
    });
    const client = new OpenAiApiClient({
      fetch,
      budget,
      loadKey: async () => server.expectedKey,
      baseUrl: `${server.baseUrl}/v1`,
    });
    const before = existsSync(budgetFile) ? JSON.parse(readFileSync(budgetFile, 'utf8')) as { requests: number } : { requests: 0 };
    for await (const _ev of client.stream({
      model: M2_LIVE_MODEL,
      turns: [{ role: 'user', text: '내 필수교육 어디까지 했나' }],
      maxOutputTokens: 400,
    })) {
      /* 모의 서버 응답만 소비한다 */
    }
    const after = JSON.parse(readFileSync(budgetFile, 'utf8')) as { requests: number; inputTokens: number; outputTokens: number; unsettled: number; costMicroUsd: number };
    expect(after.requests - before.requests).toBe(1);
    expect(after.inputTokens).toBe(40);
    expect(after.outputTokens).toBe(10);
    expect(after.unsettled).toBe(0);
    expect(after.costMicroUsd).toBeGreaterThan(0);
    expect(server.inferenceCount()).toBe(1);
    for (let i = 0; i < 3; i += 1) {
      for await (const _ev of client.stream({
        model: M2_LIVE_MODEL,
        turns: [{ role: 'user', text: '내 필수교육 어디까지 했나' }],
        maxOutputTokens: 400,
      })) {
        /* 상한까지 소비 */
      }
    }
    await expect(async () => {
      for await (const _ev of client.stream({
        model: M2_LIVE_MODEL,
        turns: [{ role: 'user', text: '내 필수교육 어디까지 했나' }],
        maxOutputTokens: 400,
      })) {
        /* 다섯 번째는 거부되어야 한다 */
      }
    }).rejects.toThrow(/이번 시나리오/);
    expect(JSON.parse(readFileSync(budgetFile, 'utf8')).requests).toBe(4);
    expect(server.requests.every((row) => row.path.startsWith('/v1/'))).toBe(true);
  });
});
