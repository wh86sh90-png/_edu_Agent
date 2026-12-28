import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentRuntime } from '../../src/main/agent/runtime';
import { ScriptedModelClient } from '../../src/main/agent/scriptedModel';
import { SCENARIOS } from '../../src/main/agent/scenarios';
import { SecureStore } from '../../src/main/security/secureStore';
import { FakeEncryptor } from '../helpers/harness';

let dir = '';
let runtime: AgentRuntime | null = null;

afterEach(async () => {
  await runtime?.stop().catch(() => undefined);
  runtime = null;
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  dir = '';
});

async function openRuntime(live = false): Promise<AgentRuntime> {
  dir = await mkdtemp(join(tmpdir(), 'm1-rt-'));
  const store = new SecureStore(join(dir, 'creds'), new FakeEncryptor());
  runtime = new AgentRuntime(
    dir,
    store,
    live
      ? {
          allowed: () => true,
          model: 'scripted-mock',
          client: () => new ScriptedModelClient(SCENARIOS.A.steps),
        }
      : undefined,
  );
  await runtime.start();
  await runtime.saveCredentials('EMP-0001', 'mock-lms-pass-0001');
  return runtime;
}

describe('에이전트 런타임 시작 잠금 (MOCK, 실제 API 호출 없음)', () => {
  it('자격증명 확인 전에 잠가 모의 작업의 동시 시작을 하나만 허용한다', async () => {
    const rt = await openRuntime();
    const results = await Promise.allSettled([rt.startMock('A'), rt.startMock('B')]);
    const rejected = results.filter((r) => r.status === 'rejected');
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String((rejected[0] as PromiseRejectedResult).reason)).toMatch(/이미 실행/);
    expect((await rt.status()).busy).toBe(true);
  });

  it('자격증명 확인 전에 잠가 실제 모델 경로의 동시 시작을 하나만 허용한다', async () => {
    const rt = await openRuntime(true);
    const goal = { kind: 'enroll', courseId: 'C-101', courseTitle: '개인정보 보호 교육' };
    const results = await Promise.allSettled([rt.startLive('신청해 줘', goal), rt.startLive('다시 신청해 줘', goal)]);
    const rejected = results.filter((r) => r.status === 'rejected');
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String((rejected[0] as PromiseRejectedResult).reason)).toMatch(/이미 실행/);
    expect((await rt.status()).busy).toBe(true);
  });

  it('M1 화면용 세션 사용량은 호출 120회와 비용 $0.20 상한을 유지한다', async () => {
    const rt = await openRuntime();
    const usage = (await rt.status()).apiUsage;
    expect(usage.maxRequests).toBe(120);
    expect(usage.maxCostUsd).toBe(0.2);
    expect(usage.requests).toBe(0);
    expect(usage.inputTokens).toBe(0);
    expect(usage.outputTokens).toBe(0);
  });
});
