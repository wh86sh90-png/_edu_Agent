import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createM2LiveClient } from '../../src/main/m2/agent/live';
import {
  createM2Budget,
  isM2LiveAllowed,
  isM2PaidCallAllowed,
  M1_BUDGET_FILE,
  M2_BUDGET_FILE,
  M2_BUDGET_LIMITS,
  M2_LIVE_ENV,
  M2_LIVE_MODEL,
  M2_LIVE_VALUE,
} from '../../src/main/m2/budget';
import { API_GATE_ENV } from '../../src/main/live/apiGate';
import { PRICE_TABLE, priceFor } from '../../src/main/api/pricing';
import { buildOpenAiApiRequest } from '../../src/main/api/openaiApiClient';
import { worstCaseForBody } from '../../src/main/api/requestCost';
import { isBlockedLiveHost } from '../../src/main/m2/browser/liveHosts';

describe('M2 LIVE 준비 게이트', () => {
  it('기본값과 CI·일반 앱 환경에서는 M2 유료 호출이 닫혀 있다', () => {
    expect(isM2LiveAllowed({})).toBe(false);
    expect(isM2PaidCallAllowed({})).toBe(false);
    expect(isM2LiveAllowed({ AI_LAB_ALLOW_M1_LIVE: 'USER_APPROVED_COST' })).toBe(false);
    expect(isM2PaidCallAllowed({
      AI_LAB_ALLOW_API: 'USER_APPROVED_COST:openai',
      AI_LAB_ALLOW_M1_LIVE: 'USER_APPROVED_COST',
    })).toBe(false);
    expect(isM2PaidCallAllowed({ [M2_LIVE_ENV]: M2_LIVE_VALUE })).toBe(false);
    expect(isM2PaidCallAllowed({ [API_GATE_ENV]: 'USER_APPROVED_COST:openai' })).toBe(false);
    expect(isM2PaidCallAllowed({
      [M2_LIVE_ENV]: 'USER_APPROVED_COST:openai',
      [API_GATE_ENV]: 'USER_APPROVED_COST:openai',
    })).toBe(false);
    expect(isM2LiveAllowed()).toBe(false);
    expect(isM2PaidCallAllowed()).toBe(false);
  });

  it('두 게이트가 모두 정확할 때만 연다. 이 시험은 키를 읽거나 요청을 보내지 않는다', () => {
    expect(isM2PaidCallAllowed({
      [M2_LIVE_ENV]: M2_LIVE_VALUE,
      [API_GATE_ENV]: 'USER_APPROVED_COST:openai',
    })).toBe(true);
  });

  it('닫힌 게이트에서는 키를 읽지 않고 예산 파일도 만들지 않는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm2-live-prep-'));
    const m1 = join(dir, M1_BUDGET_FILE);
    const m2 = join(dir, M2_BUDGET_FILE);
    writeFileSync(m1, JSON.stringify({
      version: 1, requests: 116, catalogRequests: 0, costMicroUsd: 13514, inputTokens: 1, outputTokens: 1, unsettled: 0, reservations: {},
    }));
    const before = readFileSync(m1, 'utf8');
    let keyReads = 0;
    let fetches = 0;
    const budget = createM2Budget(m2);
    const client = createM2LiveClient({
      budget,
      isOpen: () => false,
      loadKey: async () => {
        keyReads += 1;
        throw new Error('닫힌 게이트에서 키를 읽으면 안 됩니다');
      },
    });
    await expect(async () => {
      for await (const _ev of client.stream({
        model: M2_LIVE_MODEL,
        turns: [{ role: 'user', text: '내 필수교육 어디까지 했나' }],
        maxOutputTokens: 400,
      })) {
        fetches += 1;
      }
    }).rejects.toThrow(/잠겨|시나리오|게이트|승인|L1|MacBook/);
    expect(keyReads).toBe(0);
    expect(fetches).toBe(0);
    expect(existsSync(m2)).toBe(false);
    expect(readFileSync(m1, 'utf8')).toBe(before);
    expect((await budget.status()).requests).toBe(0);
  });

  it('M2 상한과 가격표와 실제 기관 차단을 유지한다', () => {
    expect(M2_BUDGET_LIMITS).toEqual({ maxRequests: 120, maxCatalogRequests: 0, maxCostUsd: 0.2 });
    expect(M2_BUDGET_FILE).not.toBe(M1_BUDGET_FILE);
    expect(priceFor(M2_LIVE_MODEL)).toEqual(PRICE_TABLE['gpt-6-luna']);
    expect(PRICE_TABLE['gpt-6-luna']).toEqual({ input: 0.1, inputWorst: 0.125, output: 0.5, imageTokensWorst: 8 });
    expect(isBlockedLiveHost('edu.cbe.go.kr')).toBe(true);
    expect(isBlockedLiveHost('learning.neti.go.kr')).toBe(true);
    const body = JSON.stringify(buildOpenAiApiRequest({
      model: M2_LIVE_MODEL,
      turns: [{ role: 'user', text: '내 필수교육 어디까지 했나' }],
      tools: [{ name: 'read_own_status', description: '본인 현황', parameters: { type: 'object', properties: {}, required: [], additionalProperties: false } }],
      maxOutputTokens: 400,
    }));
    const worst = worstCaseForBody(body, () => new Date('2026-12-31T00:00:00Z'));
    expect(worst).toBeGreaterThan(0);
    expect(worst).toBeLessThan(200_000);
  });

  it('CI 워크플로는 M2 실제 호출 게이트를 열지 않는다', () => {
    const ci = readFileSync(join(process.cwd(), '.github/workflows/ci.yml'), 'utf8');
    expect(ci).not.toContain('AI_LAB_ALLOW_M2_LIVE');
    expect(ci).not.toContain('AI_LAB_ALLOW_API=USER_APPROVED_COST');
    const cdp = readFileSync(join(process.cwd(), 'scripts/m2-cdp.mjs'), 'utf8');
    expect(cdp).toContain("AI_LAB_ALLOW_M2_LIVE: ''");
    expect(cdp).toContain("AI_LAB_ALLOW_M2_SCENARIO: ''");
    expect(ci).not.toContain('m2:live-integration:live');
  });
});
