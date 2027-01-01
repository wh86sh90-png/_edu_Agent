import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createM2LiveBinding, createM2LiveClient } from '../../src/main/m2/agent/live';
import { createM2Budget, M2_BUDGET_FILE, M2_LIVE_MODEL } from '../../src/main/m2/budget';
import { M2MockOpenAiServer } from '../helpers/m2MockOpenAi';

const OPEN_ENV = {
  AI_LAB_ALLOW_API: 'USER_APPROVED_COST:openai',
  AI_LAB_ALLOW_M2_LIVE: 'USER_APPROVED_COST',
  AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L1',
  AI_LAB_M2_LIVE_SCENARIO: 'L1',
};

async function consume(client: ReturnType<typeof createM2LiveClient>): Promise<void> {
  for await (const _ev of client.stream({
    model: M2_LIVE_MODEL,
    turns: [{ role: 'user', text: '내 필수교육 어디까지 했나' }],
    maxOutputTokens: 400,
  })) {
    /* 모의 응답만 소비한다 */
  }
}

describe('M2 유료 경로 직접 진입 제한', () => {
  const server = new M2MockOpenAiServer();

  beforeAll(async () => {
    await server.start();
  });
  afterAll(async () => {
    await server.stop();
  });

  async function attempt(input: { env?: NodeJS.ProcessEnv; platform?: string; maxCalls?: number }) {
    const dir = mkdtempSync(join(tmpdir(), 'm2-paid-path-'));
    const budgetFile = join(dir, M2_BUDGET_FILE);
    let keyReads = 0;
    const before = server.requests;
    const client = createM2LiveClient({
      budget: createM2Budget(budgetFile, input.maxCalls ?? 4),
      env: input.env ?? {},
      platform: input.platform ?? 'darwin',
      baseUrl: server.baseUrl,
      loadKey: async () => {
        keyReads += 1;
        return server.expectedKey;
      },
    });
    const binding = createM2LiveBinding({
      budget: createM2Budget(join(dir, 'bind-' + M2_BUDGET_FILE), 4),
      env: input.env ?? {},
      platform: input.platform ?? 'darwin',
      baseUrl: server.baseUrl,
      loadKey: async () => {
        keyReads += 1;
        return server.expectedKey;
      },
    });
    await expect(consume(client)).rejects.toThrow(/잠겨|시나리오|게이트|승인|MacBook|L1~L4|L1·L2·L3|L1|상한|하나만/);
    expect(binding.allowed()).toBe(false);
    expect(() => binding.client()).toThrow(/잠겨|시나리오|게이트|승인|MacBook|L1~L4|L1·L2·L3|L1|상한|하나만/);
    expect(keyReads).toBe(0);
    expect(server.requests).toBe(before);
    expect(existsSync(budgetFile)).toBe(false);
  }

  it('시나리오 승인이 없으면 스크립트를 거치지 않아도 호출이 나가지 않는다', async () => {
    await attempt({
      env: {
        AI_LAB_ALLOW_API: 'USER_APPROVED_COST:openai',
        AI_LAB_ALLOW_M2_LIVE: 'USER_APPROVED_COST',
        AI_LAB_M2_LIVE_SCENARIO: 'L1',
      },
    });
  });

  it('리눅스에서는 게이트가 있어도 유료 클라이언트가 호출하지 않는다', async () => {
    await attempt({ env: OPEN_ENV, platform: 'linux' });
  });

  it('L2 LIVE 는 L1 PASS 없이 유료 경로에서 거부한다', async () => {
    await attempt({
      env: {
        ...OPEN_ENV,
        AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L2',
        AI_LAB_M2_LIVE_SCENARIO: 'L2',
      },
    });
  });

  it('L3 LIVE 는 L1+L2 PASS 없이 유료 경로에서 거부한다', async () => {
    await attempt({
      env: {
        ...OPEN_ENV,
        AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L3',
        AI_LAB_M2_LIVE_SCENARIO: 'L3',
        AI_LAB_M2_L1_LIVE_PASS: 'USER_CONFIRMED_L1_PASS',
      },
    });
  });

  it('L4 LIVE 는 유료 경로에서 거부한다', async () => {
    await attempt({
      env: {
        ...OPEN_ENV,
        AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L4',
        AI_LAB_M2_LIVE_SCENARIO: 'L4',
        AI_LAB_M2_L1_LIVE_PASS: 'USER_CONFIRMED_L1_PASS',
        AI_LAB_M2_L2_LIVE_PASS: 'USER_CONFIRMED_L2_PASS',
      },
    });
  });

  it('L5 는 유료 경로에서 거부한다', async () => {
    await attempt({
      env: {
        ...OPEN_ENV,
        AI_LAB_ALLOW_M2_SCENARIO: 'USER_APPROVED_COST:L5',
        AI_LAB_M2_LIVE_SCENARIO: 'L5',
      },
    });
  });

  it('시나리오 상한을 넘기면 다음 호출이 나가지 않는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm2-paid-cap-'));
    const budgetFile = join(dir, M2_BUDGET_FILE);
    let keyReads = 0;
    const client = createM2LiveClient({
      budget: createM2Budget(budgetFile, 8),
      env: OPEN_ENV,
      platform: 'darwin',
      baseUrl: server.baseUrl,
      loadKey: async () => {
        keyReads += 1;
        return server.expectedKey;
      },
    });
    const before = server.requests;
    for (let i = 0; i < 4; i += 1) await consume(client);
    expect(server.requests - before).toBe(4);
    expect(keyReads).toBe(4);
    await expect(consume(client)).rejects.toThrow(/상한/);
    expect(server.requests - before).toBe(4);
    expect(keyReads).toBe(4);
  });
});
