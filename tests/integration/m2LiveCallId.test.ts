import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { M2EducationAgentRuntime } from '../../src/main/m2/agent/runtime';
import { createM2LiveBinding } from '../../src/main/m2/agent/live';
import { M2AppBrowserRuntime } from '../../src/main/m2/browser/appRuntime';
import { M2_BUDGET_FILE, M2_LIVE_MODEL } from '../../src/main/m2/budget';
import { M2Runtime } from '../../src/main/m2/runtime';
import { M2MockOpenAiServer } from '../helpers/m2MockOpenAi';

const liveEnv = {
  AI_LAB_ALLOW_API: 'USER_APPROVED_COST:openai',
  AI_LAB_ALLOW_M2_LIVE: 'USER_APPROVED_COST',
  AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L1',
  AI_LAB_M2_LIVE_SCENARIO: 'L1',
};

describe('M2 LIVE call_id 와 providerState', () => {
  const mock = new M2MockOpenAiServer();
  let dir: string;
  let runtime: M2Runtime;
  let browser: M2AppBrowserRuntime;

  beforeEach(async () => {
    await mock.start();
    dir = await mkdtemp(join(tmpdir(), 'm2-live-callid-'));
    runtime = new M2Runtime(dir, join(dir, 'lab', M2_BUDGET_FILE), 4);
    browser = new M2AppBrowserRuntime(runtime.service, dir, { headless: true, allowMockPasswordEntry: true });
  });

  afterEach(async () => {
    await browser.stopAll().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
    mock.requests = 0;
  });

  it('providerState 를 유지하면 모의 OpenAI 두 턴이 성공한다', async () => {
    const binding = createM2LiveBinding({
      budget: runtime.apiBudget,
      loadKey: async () => mock.expectedKey,
      env: liveEnv,
      platform: 'darwin',
      baseUrl: mock.baseUrl,
    });
    const agent = new M2EducationAgentRuntime(runtime.service, browser, binding, { maxModelCalls: 4, maxToolCalls: 8 }, {
      env: liveEnv,
      platform: 'darwin',
    });
    const learner = await runtime.service.login(11, 'learner1', 'mock-learner-pass');
    const answer = await agent.ask(learner.sessionId, 11, '내 필수교육 어디까지 했나');
    expect(answer.status).toBe('SUCCEEDED');
    expect(answer.paidCalls).toBe(2);
    expect(mock.requests).toBe(2);
    expect(existsSync(join(dir, 'lab', M2_BUDGET_FILE))).toBe(true);
    agent.clear(11);
  });

  it('providerState 가 없으면 두 번째 모델 호출이 call_id 오류로 실패하고 apiError 를 남긴다', async () => {
    let calls = 0;
    const broken = createM2LiveBinding({
      budget: runtime.apiBudget,
      loadKey: async () => mock.expectedKey,
      env: liveEnv,
      platform: 'darwin',
      baseUrl: mock.baseUrl,
    });
    const brokenRuntime = new M2EducationAgentRuntime(runtime.service, browser, {
      allowed: broken.allowed,
      client: () => ({
        listModels: broken.client().listModels.bind(broken.client()),
        async *stream(req) {
          calls += 1;
          const inner = broken.client();
          for await (const ev of inner.stream(req)) {
            if (ev.type === 'completed' && calls === 1) {
              yield { ...ev, providerState: null };
              return;
            }
            yield ev;
          }
        },
      }),
      model: M2_LIVE_MODEL,
    }, { maxModelCalls: 4, maxToolCalls: 8 }, { env: liveEnv, platform: 'darwin' });
    const learner = await runtime.service.login(11, 'learner1', 'mock-learner-pass');
    const answer = await brokenRuntime.ask(learner.sessionId, 11, '내 필수교육 어디까지 했나');
    expect(answer.status).toBe('FAILED');
    expect(answer.failureReason).toMatch(/invalid_function_call_linkage|matching function_call/i);
    expect(answer.apiError?.code).toBe('invalid_function_call_linkage');
    expect(answer.apiError?.status).toBe(400);
    expect(answer.apiError?.requestId).toBe('req_m2_mock_bad_call');
    brokenRuntime.clear(11);
  });
});

describe('M2 LIVE 보고서 attempt 보존', () => {
  it('최신을 덮어쓸 때 이전 최신을 attempt 로 남긴다', async () => {
    const { writeM2LiveReport, blockedM2LiveReport } = await import('../../src/main/m2/liveReport');
    const dir = await mkdtemp(join(tmpdir(), 'm2-live-attempt-'));
    try {
      const first = blockedM2LiveReport({ scenario: 'L1', mode: 'live', reason: '첫 실패', verdict: 'FAIL' });
      writeM2LiveReport(dir, first);
      const second = { ...first, evidenceSummary: '두 번째', failureReason: '두 번째' };
      const { preservedAttemptStem } = writeM2LiveReport(dir, second);
      expect(preservedAttemptStem).toBe('L1-live-attempt-1');
      expect(readFileSync(join(dir, 'L1-live-attempt-1.json'), 'utf8')).toContain('첫 실패');
      expect(readFileSync(join(dir, 'L1-live.json'), 'utf8')).toContain('두 번째');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});