import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ModelClient } from '../../src/main/api/types';
import { M2EducationAgentRuntime } from '../../src/main/m2/agent/runtime';
import { M2AppBrowserRuntime } from '../../src/main/m2/browser/appRuntime';
import { isM2PaidCallAllowed, M2_BUDGET_FILE, M2_LIVE_MODEL } from '../../src/main/m2/budget';
import { M2Runtime } from '../../src/main/m2/runtime';

let dir: string;
let runtime: M2Runtime;
let browser: M2AppBrowserRuntime;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'm2-live-agent-'));
  runtime = new M2Runtime(dir);
  browser = new M2AppBrowserRuntime(runtime.service, dir, { headless: true, allowMockPasswordEntry: true });
});

afterEach(async () => {
  await browser.stopAll().catch(() => undefined);
  await rm(dir, { recursive: true, force: true });
});

describe('M2 LIVE 준비: 기본 앱 경로', () => {
  it('게이트가 닫혀 있으면 모의 모델만 쓰고 유료 호출과 예산 파일을 만들지 않는다', async () => {
    expect(isM2PaidCallAllowed()).toBe(false);
    let liveCreates = 0;
    const liveClient: ModelClient = {
      listModels: async () => [{ id: M2_LIVE_MODEL, displayName: M2_LIVE_MODEL }],
      async *stream() {
        throw new Error('닫힌 게이트에서 실제 모델을 호출하면 안 됩니다');
      },
    };
    const agent = new M2EducationAgentRuntime(runtime.service, browser, {
      allowed: () => isM2PaidCallAllowed(),
      client: () => {
        liveCreates += 1;
        return liveClient;
      },
      model: M2_LIVE_MODEL,
    });
    const learner = await runtime.service.login(11, 'learner1', 'mock-learner-pass');
    const answer = await agent.ask(learner.sessionId, 11, '내 필수교육 어디까지 했나');
    expect(answer.status).toBe('SUCCEEDED');
    expect(answer.paidCalls).toBe(0);
    expect(liveCreates).toBe(0);
    expect(agent.liveClientCreated(11)).toBe(false);
    expect(agent.modelInputs(11).length).toBeGreaterThan(0);
    expect(existsSync(join(dir, 'lab', M2_BUDGET_FILE))).toBe(false);
    agent.clear(11);
  });

  it('시험용으로 연 경로도 주입한 가짜 모델만 쓰고 네트워크 요청은 없다', async () => {
    let calls = 0;
    const fake: ModelClient = {
      listModels: async () => [{ id: M2_LIVE_MODEL, displayName: M2_LIVE_MODEL }],
      async *stream(req) {
        calls += 1;
        expect(req.model).toBe(M2_LIVE_MODEL);
        expect(req.maxOutputTokens).toBe(400);
        if (calls === 1) {
          yield { type: 'completed', text: '', toolCalls: [{ callId: 'live-1', name: 'read_own_status', arguments: '{}' }], providerState: null };
          return;
        }
        yield { type: 'completed', text: '현황을 확인했습니다', toolCalls: [], providerState: null };
      },
    };
    const agent = new M2EducationAgentRuntime(runtime.service, browser, {
      allowed: () => true,
      client: () => fake,
      model: M2_LIVE_MODEL,
    }, undefined, {
      platform: 'darwin',
      env: {
        AI_LAB_ALLOW_API: 'USER_APPROVED_COST:openai',
        AI_LAB_ALLOW_M2_LIVE: 'USER_APPROVED_COST',
        AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L1',
        AI_LAB_M2_LIVE_SCENARIO: 'L1',
      },
    });
    const learner = await runtime.service.login(11, 'learner1', 'mock-learner-pass');
    const answer = await agent.ask(learner.sessionId, 11, '내 필수교육 어디까지 했나');
    expect(answer.status).toBe('SUCCEEDED');
    expect(answer.paidCalls).toBe(2);
    expect(calls).toBe(2);
    expect(existsSync(join(dir, 'lab', M2_BUDGET_FILE))).toBe(false);
    agent.clear(11);
  });
});
